"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clearAdminSessionCookie } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  cancelAgencyPayoutRequest,
  markAgencyPayoutRequestPaid,
} from "@/lib/domain/agency-payouts";
import { generateAllAgencyMonthlySettlements } from "@/lib/domain/agency-settlements";
import { requirePlatformAdmin } from "@/lib/guards";

export async function toggleInvoiceEdoSentAction(formData: FormData) {
  await requirePlatformAdmin();
  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  const markSent = String(formData.get("sent") ?? "") === "1";
  if (!invoiceId) return;

  await prisma.hotelDepositInvoice.updateMany({
    where: { id: invoiceId, status: "CREDITED" },
    data: {
      edoSentAt: markSent ? new Date() : null,
    },
  });

  revalidatePath("/admin");
}

export async function toggleAgencySettlementEdoAction(formData: FormData) {
  await requirePlatformAdmin();
  const settlementId = String(formData.get("settlementId") ?? "").trim();
  const markSent = String(formData.get("sent") ?? "") === "1";
  if (!settlementId) return;

  await prisma.agencyMonthlySettlement.updateMany({
    where: { id: settlementId },
    data: {
      edoSentAt: markSent ? new Date() : null,
    },
  });

  revalidatePath("/admin");
  revalidatePath("/agency/finance");
}

export async function generateAgencySettlementsNowAction(formData: FormData) {
  await requirePlatformAdmin();
  const rawPeriod = String(formData.get("period") ?? "").trim(); // "YYYY-MM" or ""
  let year: number | undefined;
  let month: number | undefined;
  const m = rawPeriod.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    year = Number(m[1]);
    month = Number(m[2]);
  }
  await generateAllAgencyMonthlySettlements({
    year,
    month,
    forceRefresh: true,
    notifyAgencies: true,
  });

  revalidatePath("/admin");
  revalidatePath("/agency/finance");
}

export async function markAgencyPayoutPaidAction(formData: FormData) {
  await requirePlatformAdmin();
  const requestId = String(formData.get("requestId") ?? "").trim();
  if (!requestId) return;
  await markAgencyPayoutRequestPaid({ requestId });
  revalidatePath("/admin");
  revalidatePath("/agency/finance");
}

export async function cancelAgencyPayoutAction(formData: FormData) {
  await requirePlatformAdmin();
  const requestId = String(formData.get("requestId") ?? "").trim();
  if (!requestId) return;
  await cancelAgencyPayoutRequest(requestId);
  revalidatePath("/admin");
  revalidatePath("/agency/finance");
}

export async function adminLogoutAction() {
  clearAdminSessionCookie();
  redirect("/admin/login");
}
