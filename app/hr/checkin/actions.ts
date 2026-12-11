"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";
import { blindOver } from "@/lib/domain/reviews";
import { notifyNoShowAlert } from "@/lib/domain/operational-alerts";
import { releaseHire } from "@/lib/domain/hiring";
import { dispatchJumpPayoutForApplication } from "@/lib/domain/jump-payouts";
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
  if (app.shift.status === "CANCELLED") return null;
  // FIN-3: запрещаем сотруднику отеля отмечать чекин/подтверждать часы самому себе
  if (app.workerId === user.id) return null;
  if (app.shift.orgId !== ctx.org.id) return null;
  if (!canAccessDepartment(ctx, app.shift.department?.name)) return null;

  return { user, ctx, app };
}

export async function checkInWorker(formData: FormData) {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return;

  const { app } = loaded;
  // Защита от повторного чекина, перезаписи NO_SHOW/подтверждённой/оплаченной смены
  if (
    app.checkedInAt !== null ||
    app.supervisorConfirmedAt !== null ||
    app.outcome !== null ||
    app.payoutStatus === "PAID" ||
    app.payoutStatus === "PROCESSING"
  ) {
    return;
  }

  const now = new Date();
  // Нельзя отметить приход более чем за 4 часа до начала смены
  if (now.getTime() < app.shift.shiftStart.getTime() - 4 * 3_600_000) {
    return;
  }
  const lateMs = now.getTime() - app.shift.shiftStart.getTime();
  const lateMinutes = lateMs > 5 * 60_000 ? Math.round(lateMs / 60_000) : 0;

  // Важно: НЕ выставляем outcome="SHOWED" при приходе — факт отработанных часов
  // и биллинг фиксируются при подтверждении чекаута (confirmCheckoutAndRate).
  // Условный updateMany защищает от гонки с параллельным NO_SHOW или оплатой.
  await prisma.application.updateMany({
    where: {
      id: appId,
      status: "HIRED",
      checkedInAt: null,
      supervisorConfirmedAt: null,
      outcome: null,
      payoutStatus: { notIn: ["PAID", "PROCESSING"] },
    },
    data: {
      checkedInAt: now,
      lateMinutes,
    },
  });

  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
}

export async function markWorkerNoShow(formData: FormData) {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return;

  const { app } = loaded;
  const now = new Date();
  // Нельзя отметить невыход до начала смены, после прихода/подтверждения/исхода или на оплаченной смене
  if (
    now.getTime() < app.shift.shiftStart.getTime() ||
    app.checkedInAt !== null ||
    app.supervisorConfirmedAt !== null ||
    app.outcome !== null ||
    app.payoutStatus === "PAID" ||
    app.payoutStatus === "PROCESSING"
  ) {
    return;
  }

  const markedNoShow = await prisma.$transaction(async (tx) => {
    const updated = await tx.application.updateMany({
      where: {
        id: appId,
        status: "HIRED",
        checkedInAt: null,
        supervisorConfirmedAt: null,
        outcome: null,
        payoutStatus: { notIn: ["PAID", "PROCESSING"] },
      },
      data: {
        outcome: "NO_SHOW",
        outcomeAt: now,
        actualMinutes: 0,
        supervisorConfirmedAt: now,
      },
    });
    if (updated.count === 0) return false;
    await tx.review.deleteMany({
      where: {
        shiftId: app.shiftId,
        OR: [
          { authorRole: "HR", subjectId: app.workerId },
          { authorRole: "WORKER", authorId: app.workerId },
        ],
      },
    });
    return true;
  });

  if (markedNoShow) {
    await notifyNoShowAlert({ applicationId: appId, actorUserId: loaded.user.id }).catch((err) =>
      logNonCriticalError("checkin.markWorkerNoShow.notify", err),
    );
  }

  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
}

function resolveCheckoutDate(baseCheckIn: Date, checkoutTimeRaw: string): Date | null {
  const m = /^(\d{2}):(\d{2})$/.exec(checkoutTimeRaw.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  const out = new Date(
    baseCheckIn.getFullYear(),
    baseCheckIn.getMonth(),
    baseCheckIn.getDate(),
    hh,
    mm,
    0,
    0,
  );
  // Ночная смена через полночь: время ухода меньше времени прихода → следующие сутки
  if (out.getTime() <= baseCheckIn.getTime()) {
    out.setDate(out.getDate() + 1);
  }
  return out;
}

export async function confirmCheckoutAndRate(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const appId = String(formData.get("appId") ?? "");
  const loaded = await loadAuthorizedApp(appId);
  if (!loaded) return { ok: false, error: "Нет доступа к этой смене" };

  const { user, ctx, app } = loaded;
  // Запрещаем мутировать уже оплаченные или находящиеся в выплате смены
  if (app.payoutStatus === "PAID" || app.payoutStatus === "PROCESSING") {
    return { ok: false, error: "Смена уже передана в оплату — изменить часы нельзя" };
  }

  const now = new Date();
  if (now.getTime() < app.shift.shiftStart.getTime()) {
    return { ok: false, error: "Смена ещё не началась — подтверждение часов и невыхода доступно после времени начала смены" };
  }

  const planned = plannedHoursOf(app.shift);
  const effectiveCheckIn = app.checkedInAt ?? app.shift.shiftStart;
  const rawCheckoutTime = String(formData.get("checkoutTime") ?? "").trim();
  const parsedCheckoutAt = rawCheckoutTime
    ? resolveCheckoutDate(effectiveCheckIn, rawCheckoutTime)
    : null;
  const rawHoursStr = String(formData.get("actualHours") ?? "").trim().replace(",", ".");
  // Если передано только время ухода (без часов) — считаем часы от времени прихода;
  // пустая строка без времени ухода не должна молча превращаться в 0 (NO_SHOW).
  if (rawHoursStr === "" && !parsedCheckoutAt) {
    return { ok: false, error: "Укажите фактически отработанные часы или время ухода" };
  }
  const rawHours =
    rawHoursStr !== ""
      ? Number(rawHoursStr)
      : Math.round(((parsedCheckoutAt!.getTime() - effectiveCheckIn.getTime()) / 3_600_000) * 100) / 100;
  const maxAllowedHours =
    app.shift.kind === "HOURLY"
      ? Math.max(24, Math.ceil(planned * 2))
      : Math.max(240, Math.ceil(planned * 1.5));
  if (!Number.isFinite(rawHours) || rawHours < 0 || rawHours > maxAllowedHours) {
    return {
      ok: false,
      error: `Допустимое значение часов: от 0 до ${maxAllowedHours}`,
    };
  }

  const actualMinutes = Math.round(rawHours * 60);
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

  const txResult = await prisma.$transaction(async (tx): Promise<{ ok: boolean; error?: string }> => {
    if (actualMinutes === 0) {
      // Соблюдаем заморозку отзывов: если работник уже оставил отзыв по смене, нельзя перевести её в невыход
      const workerReviewExists = await tx.review.findFirst({
        where: {
          shiftId: app.shiftId,
          authorRole: "WORKER",
          authorId: app.workerId,
        },
        select: { id: true },
      });
      if (workerReviewExists) {
        return {
          ok: false,
          error: "Исполнитель уже оставил отзыв по смене — перевести в невыход нельзя",
        };
      }
    }

    const updated = await tx.application.updateMany({
      where: {
        id: appId,
        status: "HIRED",
        payoutStatus: { notIn: ["PAID", "PROCESSING"] },
      },
      data: {
        checkedInAt: actualMinutes > 0 ? effectiveCheckIn : app.checkedInAt,
        checkedOutAt:
          actualMinutes > 0
            ? (parsedCheckoutAt ?? app.checkedOutAt ?? now)
            : null,
        actualMinutes,
        lateMinutes,
        outcome: actualMinutes > 0 ? "SHOWED" : "NO_SHOW",
        outcomeAt: now,
        supervisorConfirmedAt: now,
        supervisorRating,
        supervisorNote,
        payoutStatus:
          actualMinutes > 0 && (app.agencyId === null || app.payoutChannel === "JUMP_DIRECT")
            ? "READY"
            : "PENDING",
      },
    });
    if (updated.count === 0) {
      return { ok: false, error: "Смена уже передана в оплату — изменить часы нельзя" };
    }

    if (supervisorRating && actualMinutes > 0) {
      // Соблюдаем 7-дневную слепоту отзывов: публикуем сразу только если окно слепоты истекло
      // или исполнитель уже оставил свой отзыв (тогда раскрываем оба попарно).
      const workerReview = await tx.review.findFirst({
        where: {
          shiftId: app.shiftId,
          authorRole: "WORKER",
          authorId: app.workerId,
        },
        select: { id: true, publishedAt: true },
      });
      const shouldPublish = blindOver(app.shift.shiftEnd, now) || Boolean(workerReview);

      const existingHrReview = await tx.review.findFirst({
        where: { shiftId: app.shiftId, authorRole: "HR", subjectId: app.workerId },
        select: { id: true, publishedAt: true },
      });
      if (existingHrReview) {
        // Не перезаписываем уже опубликованный отзыв (защита слепоты отзывов, FIN-4)
        if (!existingHrReview.publishedAt) {
          await tx.review.update({
            where: { id: existingHrReview.id },
            data: {
              rating: supervisorRating,
              text: supervisorNote,
              ...(shouldPublish ? { publishedAt: now } : {}),
            },
          });
        }
      } else {
        await tx.review.create({
          data: {
            shiftId: app.shiftId,
            authorId: user.id,
            subjectId: app.workerId,
            authorRole: "HR",
            rating: supervisorRating,
            text: supervisorNote,
            publishedAt: shouldPublish ? now : null,
          },
        });
      }
      if (workerReview && !workerReview.publishedAt) {
        await tx.review.update({
          where: { id: workerReview.id },
          data: { publishedAt: now },
        });
      }
    } else if (actualMinutes === 0) {
      // Удаляем только HR-оценку (отзыв работника защищён проверкой выше)
      await tx.review.deleteMany({
        where: {
          shiftId: app.shiftId,
          authorRole: "HR",
          subjectId: app.workerId,
        },
      });
    }

    if (["TOP", "BLACKLIST", "NONE"].includes(listAction)) {
      const existingClearance = await tx.workerOrgClearance.findUnique({
        where: { orgId_workerId: { orgId: ctx.org.id, workerId: app.workerId } },
        select: { listStatus: true },
      });
      // Супервайзер без права SECURITY не может снять уже установленный BLACKLIST через чекин (M-15)
      const blockedBlacklistClear =
        existingClearance?.listStatus === "BLACKLIST" &&
        listAction !== "BLACKLIST" &&
        !ctx.can("SECURITY");
      if (!blockedBlacklistClear) {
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
    }
    return { ok: true };
  });

  if (!txResult.ok) {
    revalidatePath("/hr/checkin");
    return txResult;
  }

  if (listAction === "BLACKLIST") {
    const futureNow = new Date();
    await prisma.application.updateMany({
      where: {
        workerId: app.workerId,
        status: "PENDING",
        shift: { orgId: ctx.org.id },
      },
      data: { status: "REJECTED" },
    });
    const upcomingHired = await prisma.application.findMany({
      where: {
        workerId: app.workerId,
        status: "HIRED",
        checkedInAt: null,
        outcome: null,
        shift: { orgId: ctx.org.id, shiftStart: { gt: futureNow } },
      },
      select: { id: true },
    });
    for (const futureApp of upcomingHired) {
      await releaseHire(futureApp.id, user.id, ctx.org.id);
    }
  }

  if (actualMinutes === 0 && app.outcome !== "NO_SHOW") {
    await notifyNoShowAlert({ applicationId: appId, actorUserId: user.id }).catch((err) =>
      logNonCriticalError("checkin.confirmCheckout.noShowNotify", err),
    );
  }

  if (actualMinutes > 0 && app.agencyId === null) {
    await dispatchJumpPayoutForApplication(appId).catch((err) =>
      logNonCriticalError("checkin.confirmCheckout.jumpPayout", err),
    );
  }

  revalidatePath("/hr");
  revalidatePath("/hr/checkin");
  revalidatePath("/hr/timesheet");
  revalidatePath("/hr/finance");
  revalidatePath("/finance");
  revalidatePath("/hr/analytics");
  revalidatePath("/hr/security");
  return { ok: true };
}
