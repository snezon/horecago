"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";
import { notifyNoShowAlert } from "@/lib/domain/operational-alerts";
import { logNonCriticalError } from "@/lib/guards";

async function loadAuthorizedApp(appId: string) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("CHECKIN")) redirect("/hr");

  const app = await prisma.application.findUnique({
    where: { id: appId },
    include: {
      shift: {
        include: { department: { select: { name: true } } },
      },
    },
  });
  if (!app || app.status !== "HIRED") return null;
  if (app.shift.orgId !== ctx.org.id) return null;
  if (!canAccessDepartment(ctx, app.shift.department?.name)) return null;

  return { user, ctx, app };
}

export async function checkInWorker(formData: FormData) {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return;

  const now = new Date();
  const lateMs = now.getTime() - loaded.app.shift.shiftStart.getTime();
  const lateMinutes = lateMs > 5 * 60_000 ? Math.round(lateMs / 60_000) : 0;

  await prisma.application.update({
    where: { id: appId },
    data: {
      checkedInAt: now,
      lateMinutes,
      outcome: "SHOWED",
      outcomeAt: now,
    },
  });

  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
}

export async function markWorkerNoShow(formData: FormData) {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return;

  const now = new Date();
  await prisma.application.update({
    where: { id: appId },
    data: {
      outcome: "NO_SHOW",
      outcomeAt: now,
      actualMinutes: 0,
      supervisorConfirmedAt: now,
    },
  });

  await notifyNoShowAlert({ applicationId: appId, actorUserId: loaded.user.id }).catch((err) =>
    logNonCriticalError("checkin.markWorkerNoShow.notify", err),
  );

  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
}

export async function confirmCheckoutAndRate(formData: FormData) {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return;

  const { user, ctx, app } = loaded;
  const now = new Date();
  const planned = plannedHoursOf(app.shift);
  const rawHours = Number(String(formData.get("actualHours") ?? "").replace(",", "."));
  const actualHours =
    Number.isFinite(rawHours) && rawHours >= 0 && rawHours <= 240 ? rawHours : planned;
  const actualMinutes = Math.round(actualHours * 60);
  const rawLate = Number(formData.get("lateMinutes") ?? app.lateMinutes);
  const lateMinutes = Number.isFinite(rawLate) ? Math.max(0, Math.min(1440, Math.round(rawLate))) : 0;
  const ratingRaw = Number(formData.get("rating") ?? 0);
  const supervisorRating =
    actualMinutes > 0 && Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5
      ? ratingRaw
      : null;
  const rawNote = formData.get("note");
  const supervisorNote =
    rawNote === null ? app.supervisorNote : String(rawNote).trim().slice(0, 500) || null;
  const listAction = String(formData.get("listStatus") ?? "");

  await prisma.$transaction(async (tx) => {
    await tx.application.update({
      where: { id: appId },
      data: {
        checkedInAt: actualMinutes > 0 ? (app.checkedInAt ?? app.shift.shiftStart) : app.checkedInAt,
        checkedOutAt: actualMinutes > 0 ? now : null,
        actualMinutes,
        lateMinutes,
        outcome: actualMinutes > 0 ? "SHOWED" : "NO_SHOW",
        outcomeAt: now,
        supervisorConfirmedAt: now,
        supervisorRating,
        supervisorNote,
        payoutStatus:
          app.payoutStatus === "PAID"
            ? "PAID"
            : actualMinutes > 0 && app.payoutChannel === "JUMP_DIRECT"
              ? "READY"
              : "PENDING",
      },
    });

    if (supervisorRating && actualMinutes > 0) {
      await tx.review.upsert({
        where: {
          shiftId_authorId_subjectId: {
            shiftId: app.shiftId,
            authorId: user.id,
            subjectId: app.workerId,
          },
        },
        update: {
          rating: supervisorRating,
          text: supervisorNote,
          publishedAt: now,
        },
        create: {
          shiftId: app.shiftId,
          authorId: user.id,
          subjectId: app.workerId,
          authorRole: "HR",
          rating: supervisorRating,
          text: supervisorNote,
          publishedAt: now,
        },
      });
    } else if (actualMinutes === 0) {
      // Если смену перевели в невыход (0 ч), удаляем ранее выставленный отзыв по ней
      await tx.review.deleteMany({
        where: {
          shiftId: app.shiftId,
          authorId: user.id,
          subjectId: app.workerId,
        },
      });
    }

    if (["TOP", "BLACKLIST", "NONE"].includes(listAction)) {
      await tx.workerOrgClearance.upsert({
        where: { orgId_workerId: { orgId: ctx.org.id, workerId: app.workerId } },
        update: { listStatus: listAction, ...(supervisorNote ? { gradeNote: supervisorNote } : {}) },
        create: {
          orgId: ctx.org.id,
          workerId: app.workerId,
          listStatus: listAction,
          gradeNote: supervisorNote,
        },
      });
    }
  });

  if (actualMinutes === 0 && app.outcome !== "NO_SHOW") {
    await notifyNoShowAlert({ applicationId: appId, actorUserId: user.id }).catch((err) =>
      logNonCriticalError("checkin.confirmCheckout.noShowNotify", err),
    );
  }

  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
  revalidatePath("/hr/analytics");
  revalidatePath("/hr/security");
}
