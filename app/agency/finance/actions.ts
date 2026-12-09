"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";

/**
 * Отмечает отдельное начисление (смену сотрудника) как оплаченное или возвращает в «К оплате».
 */
export async function toggleApplicationPaid(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const applicationId = String(formData.get("applicationId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  if (!applicationId) return;

  const now = new Date();
  await prisma.application.updateMany({
    where: {
      id: applicationId,
      agencyId,
      status: "HIRED",
      ...(nextStatus === "PAID"
        ? {
            supervisorConfirmedAt: { not: null },
            outcome: { not: "NO_SHOW" },
            shift: { shiftEnd: { lte: now } },
          }
        : {}),
    },
    data: {
      payoutStatus: nextStatus,
    },
  });

  revalidatePath("/agency/finance");
}

/**
 * Отмечает все подтверждённые начисления по конкретному отелю как оплаченные (1 клик).
 */
export async function markHotelPayoutPaid(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const hotelId = String(formData.get("hotelId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  if (!hotelId) return;

  const now = new Date();
  await prisma.application.updateMany({
    where: {
      agencyId,
      status: "HIRED",
      supervisorConfirmedAt: { not: null },
      outcome: { not: "NO_SHOW" },
      shift: {
        orgId: hotelId,
        shiftEnd: { lte: now },
      },
    },
    data: {
      payoutStatus: nextStatus,
    },
  });

  revalidatePath("/agency/finance");
}
