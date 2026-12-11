"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/domain/access";

export async function setOrgVerified(formData: FormData) {
  const user = await requireUser();
  if (!user.emailVerifiedAt || !isAdmin(user.email)) return;

  const orgId = String(formData.get("orgId"));
  const verified = String(formData.get("verified")) === "true";

  await prisma.org.update({ where: { id: orgId }, data: { verified } });
  revalidatePath("/admin/orgs");
}

/**
 * Аккредитация связи «Отель ↔ HR-агентство» администратором платформы (SEC-2 / UX-2).
 */
export async function adminLinkAgencyToHotel(formData: FormData) {
  const user = await requireUser();
  if (!user.emailVerifiedAt || !isAdmin(user.email)) return;

  const clientOrgId = String(formData.get("clientOrgId") ?? "").trim();
  const agencyOrgId = String(formData.get("agencyOrgId") ?? "").trim();
  const contractNumber = String(formData.get("contractNumber") ?? "").trim() || null;
  const contractDate = String(formData.get("contractDate") ?? "").trim() || null;
  const rawComm = Number(String(formData.get("commissionPct") ?? "10").replace(",", "."));
  const commissionPct = Number.isFinite(rawComm) ? Math.max(0, Math.min(30, rawComm)) : 10;
  const rawVat = Number(formData.get("vatRate") ?? 0);
  const vatRate = [0, 5, 7, 10, 20, 22].includes(rawVat) ? rawVat : 0;
  const rawPayDays = Number(formData.get("paymentDays") ?? 14);
  const paymentDays = Number.isFinite(rawPayDays) ? Math.min(90, Math.max(1, Math.round(rawPayDays))) : 14;
  if (!clientOrgId || !agencyOrgId || clientOrgId === agencyOrgId) return;

  const [clientOrg, agencyOrg] = await Promise.all([
    prisma.org.findUnique({ where: { id: clientOrgId }, select: { type: true } }),
    prisma.org.findUnique({ where: { id: agencyOrgId }, select: { type: true } }),
  ]);
  if (clientOrg?.type !== "CLIENT" || agencyOrg?.type !== "AGENCY") return;

  await prisma.hotelAgencyLink.upsert({
    where: { clientOrgId_agencyOrgId: { clientOrgId, agencyOrgId } },
    update: {
      contractNumber,
      contractDate,
      commissionPct,
      vatRate,
      paymentDays,
      active: true,
    },
    create: {
      clientOrgId,
      agencyOrgId,
      contractNumber,
      contractDate,
      commissionPct,
      vatRate,
      paymentDays,
      active: true,
    },
  });
  revalidatePath("/admin/orgs");
  revalidatePath("/hr/settings");
  revalidatePath("/agency/shifts");
}

export async function adminToggleAgencyLink(formData: FormData) {
  const user = await requireUser();
  if (!user.emailVerifiedAt || !isAdmin(user.email)) return;

  const id = String(formData.get("id") ?? "").trim();
  const active = String(formData.get("active")) === "true";
  if (!id) return;

  await prisma.hotelAgencyLink.updateMany({
    where: { id },
    data: { active },
  });
  revalidatePath("/admin/orgs");
  revalidatePath("/hr/settings");
  revalidatePath("/agency/shifts");
}

/**
 * Настройка статуса и одобренного банком/ROWI факторингового лимита по HR-агентствам для отеля.
 */
export async function adminUpdateHotelFactoring(formData: FormData) {
  const user = await requireUser();
  if (!user.emailVerifiedAt || !isAdmin(user.email)) return;

  const orgId = String(formData.get("orgId") ?? "").trim();
  const rawStatus = String(formData.get("agencyFactoringStatus") ?? "NOT_CONNECTED");
  const agencyFactoringStatus = ["NOT_CONNECTED", "PENDING_LIMIT", "ACTIVE"].includes(rawStatus)
    ? rawStatus
    : "NOT_CONNECTED";
  const rawLimit = Number(String(formData.get("agencyFactoringLimitRub") ?? "0").replace(/[^\d]/g, ""));
  const agencyFactoringLimitRub = Number.isFinite(rawLimit)
    ? Math.max(0, Math.min(500_000_000, Math.round(rawLimit)))
    : 0;
  const rawDays = Number(formData.get("agencyPaymentDays") ?? 14);
  const agencyPaymentDays = Number.isFinite(rawDays)
    ? Math.max(1, Math.min(90, Math.round(rawDays)))
    : 14;
  if (!orgId) return;

  await prisma.org.updateMany({
    where: { id: orgId, type: "CLIENT" },
    data: {
      agencyFactoringStatus,
      agencyFactoringLimitRub,
      agencyPaymentDays,
    },
  });

  revalidatePath("/admin/orgs");
  revalidatePath("/hr/finance");
}
