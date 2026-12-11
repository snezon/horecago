"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clearAdminSessionCookie } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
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

export async function adminLogoutAction() {
  clearAdminSessionCookie();
  redirect("/admin/login");
}
