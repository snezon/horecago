"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { parseLocalDateInput } from "@/lib/datetime";
import { normalizeDigits, runCandidateVerification } from "@/lib/domain/verification";
import { notifySecurityRejectedToAgency } from "@/lib/domain/operational-alerts";
import { releaseHire } from "@/lib/domain/hiring";

/**
 * При финальном блоке СБ (`REJECTED`) или ЧС (`BLACKLIST`) отклоняет все
 * открытые `PENDING`-отклики и снимает будущие ещё не начатые `HIRED`-смены в этом отеле.
 */
async function revokeUpcomingOrgShifts(orgId: string, workerId: string, actorUserId: string) {
  const now = new Date();
  await prisma.application.updateMany({
    where: {
      workerId,
      status: "PENDING",
      shift: { orgId },
    },
    data: { status: "REJECTED" },
  });

  const upcomingHired = await prisma.application.findMany({
    where: {
      workerId,
      status: "HIRED",
      checkedInAt: null,
      outcome: null,
      shift: { orgId, shiftStart: { gt: now } },
    },
    select: { id: true },
  });
  for (const app of upcomingHired) {
    await releaseHire(app.id, actorUserId, orgId);
  }
}

async function workerRelatedToOrg(workerId: string, orgId: string): Promise<boolean> {
  // 152-ФЗ: одностороннее приглашение HR (initiator="HR", status="PENDING") без согласия
  // работника НЕ даёт отелю права читать/редактировать ПДн.
  // Но если WorkerOrgClearance уже существует в этом отеле (например, смену удалили после проверки),
  // сотрудник СБ должен мочь обновлять статус/снимать ЧС.
  const [application, existingClearance] = await Promise.all([
    prisma.application.findFirst({
      where: {
        workerId,
        shift: { orgId },
        OR: [{ status: "HIRED" }, { initiator: { not: "HR" } }],
      },
      select: { id: true },
    }),
    prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId, workerId } },
      select: { id: true },
    }),
  ]);
  return Boolean(application || existingClearance);
}

export async function saveAndVerifyCandidate(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) redirect("/hr");
  if (!(await canAccessSensitiveWorkerPii(user.id, ctx.org.id))) redirect("/hr/security");

  const workerId = String(formData.get("workerId") ?? "");
  const returnTab = String(formData.get("returnTab") ?? "PENDING");
  if (!workerId) return;
  if (!(await workerRelatedToOrg(workerId, ctx.org.id))) return;

  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const birthDate = String(formData.get("birthDate") ?? "").trim() || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
  const medExpiresRaw = String(formData.get("medBookExpiresAt") ?? "").trim();
  const medBookExpiresAt = medExpiresRaw ? parseLocalDateInput(medExpiresRaw) : null;

  await prisma.workerProfile.upsert({
    where: { userId: workerId },
    update: {
      inn,
      birthDate,
      passportSeries,
      passportNumber,
      medBookNumber,
      ...(medBookNumber ? { hasMedBook: true } : {}),
      ...(medBookExpiresAt ? { medBookExpiresAt } : {}),
    },
    create: {
      userId: workerId,
      inn,
      birthDate,
      passportSeries,
      passportNumber,
      medBookNumber,
      hasMedBook: Boolean(medBookNumber),
      medBookExpiresAt,
    },
  });

  await runCandidateVerification({
    workerId,
    orgId: ctx.org.id,
    checkedById: user.id,
  });

  revalidatePath("/hr/security");
  revalidatePath("/hr");
  redirect(`/hr/security?tab=${encodeURIComponent(returnTab)}&saved=1`);
}

export async function setSecurityStatus(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) redirect("/hr");
  if (!(await canAccessSensitiveWorkerPii(user.id, ctx.org.id))) redirect("/hr/security");

  const workerId = String(formData.get("workerId") ?? "");
  const status = String(formData.get("sbStatus") ?? "PENDING");
  const rawReason = String(formData.get("sbReason") ?? "").trim().slice(0, 300);
  const returnTab = String(formData.get("returnTab") ?? "PENDING");
  if (!workerId || !["APPROVED", "REVISION", "REJECTED", "PENDING"].includes(status)) return;
  if (!(await workerRelatedToOrg(workerId, ctx.org.id))) return;

  const now = new Date();
  const expires = status === "APPROVED" ? new Date(now.getTime() + 365 * 86_400_000) : null;
  const sbReason =
    status === "REVISION" || status === "REJECTED" ? rawReason || null : null;

  await prisma.workerOrgClearance.upsert({
    where: { orgId_workerId: { orgId: ctx.org.id, workerId } },
    update: {
      sbStatus: status,
      sbReason,
      sbReviewedAt: now,
      sbReviewedById: user.id,
      sbExpiresAt: expires,
    },
    create: {
      orgId: ctx.org.id,
      workerId,
      sbStatus: status,
      sbReason,
      sbReviewedAt: now,
      sbReviewedById: user.id,
      sbExpiresAt: expires,
    },
  });

  if (status === "REJECTED") {
    await revokeUpcomingOrgShifts(ctx.org.id, workerId, user.id);
  }

  if (status === "REVISION" || status === "REJECTED") {
    await notifySecurityRejectedToAgency({
      orgId: ctx.org.id,
      orgName: ctx.org.name,
      workerId,
      decision: status,
      reason: sbReason,
    }).catch(() => {});
  }

  revalidatePath("/hr/security");
  revalidatePath("/hr/checkin");
  revalidatePath("/hr");
  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect(`/hr/security?tab=${encodeURIComponent(returnTab)}&saved=1`);
}

export async function setWorkerListStatus(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || (!ctx.can("SECURITY") && !ctx.can("CHECKIN") && !ctx.can("ANALYTICS"))) {
    redirect("/hr");
  }
  if (!(await canAccessSensitiveWorkerPii(user.id, ctx.org.id))) {
    redirect(ctx.can("SECURITY") ? "/hr/security" : "/hr");
  }

  const workerId = String(formData.get("workerId") ?? "");
  const listStatus = String(formData.get("listStatus") ?? "NONE");
  const gradeNote = String(formData.get("gradeNote") ?? "").trim() || undefined;
  const returnTab = String(formData.get("returnTab") ?? "PENDING");
  if (!workerId || !["NONE", "TOP", "BLACKLIST"].includes(listStatus)) return;
  if (!(await workerRelatedToOrg(workerId, ctx.org.id))) return;

  // SEC-5 / H-4: снятие с Чёрного списка (BLACKLIST -> NONE/TOP) разрешено только СБ (право SECURITY)
  if (!ctx.can("SECURITY")) {
    const existing = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: ctx.org.id, workerId } },
      select: { listStatus: true },
    });
    if (existing?.listStatus === "BLACKLIST" && listStatus !== "BLACKLIST") {
      redirect(ctx.can("CHECKIN") ? "/hr/checkin" : "/hr/analytics");
    }
  }

  await prisma.workerOrgClearance.upsert({
    where: { orgId_workerId: { orgId: ctx.org.id, workerId } },
    update: { listStatus, ...(gradeNote !== undefined ? { gradeNote } : {}) },
    create: { orgId: ctx.org.id, workerId, listStatus, gradeNote: gradeNote ?? null },
  });

  if (listStatus === "BLACKLIST") {
    await revokeUpcomingOrgShifts(ctx.org.id, workerId, user.id);
  }

  revalidatePath("/hr/security");
  revalidatePath("/hr/checkin");
  revalidatePath("/hr/analytics");
  revalidatePath("/agency/workers");
  if (ctx.can("SECURITY")) {
    redirect(`/hr/security?tab=${encodeURIComponent(returnTab)}&saved=1`);
  }
  redirect(ctx.can("CHECKIN") ? "/hr/checkin" : "/hr/analytics");
}
