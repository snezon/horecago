"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { parseLocalDateInput } from "@/lib/datetime";
import { normalizeDigits, runCandidateVerification } from "@/lib/domain/verification";
import { notifySecurityRejectedToAgency } from "@/lib/domain/operational-alerts";

async function workerRelatedToOrg(workerId: string, orgId: string): Promise<boolean> {
  // 152-ФЗ: одностороннее приглашение HR (initiator="HR", status="PENDING") без согласия
  // работника НЕ даёт отелю права читать/редактировать ПДн и создавать WorkerOrgClearance.
  const application = await prisma.application.findFirst({
    where: {
      workerId,
      shift: { orgId },
      OR: [{ status: "HIRED" }, { initiator: { not: "HR" } }],
    },
    select: { id: true },
  });
  return Boolean(application);
}

export async function saveAndVerifyCandidate(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) redirect("/hr");

  const workerId = String(formData.get("workerId") ?? "");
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
  redirect("/hr/security?saved=1");
}

export async function setSecurityStatus(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SECURITY")) redirect("/hr");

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

  const workerId = String(formData.get("workerId") ?? "");
  const listStatus = String(formData.get("listStatus") ?? "NONE");
  const gradeNote = String(formData.get("gradeNote") ?? "").trim() || undefined;
  const returnTab = String(formData.get("returnTab") ?? "PENDING");
  if (!workerId || !["NONE", "TOP", "BLACKLIST"].includes(listStatus)) return;
  if (!(await workerRelatedToOrg(workerId, ctx.org.id))) return;

  await prisma.workerOrgClearance.upsert({
    where: { orgId_workerId: { orgId: ctx.org.id, workerId } },
    update: { listStatus, ...(gradeNote !== undefined ? { gradeNote } : {}) },
    create: { orgId: ctx.org.id, workerId, listStatus, gradeNote: gradeNote ?? null },
  });

  revalidatePath("/hr/security");
  revalidatePath("/hr/checkin");
  revalidatePath("/hr/analytics");
  revalidatePath("/agency/workers");
  redirect(`/hr/security?tab=${encodeURIComponent(returnTab)}&saved=1`);
}
