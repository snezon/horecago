"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";

/**
 * Отмечает отдельное подтверждённое начисление как оплаченное или возвращает в «К оплате».
 * Защищает статус PROCESSING от перезаписи и не требует shiftEnd <= now, если супервайзер уже подтвердил смену.
 */
export async function toggleApplicationPaid(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const applicationId = String(formData.get("applicationId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  if (!applicationId) return;

  await prisma.application.updateMany({
    where: {
      id: applicationId,
      agencyId,
      status: "HIRED",
      payoutStatus: { not: "PROCESSING" },
      ...(nextStatus === "PAID"
        ? {
            supervisorConfirmedAt: { not: null },
            outcome: { not: "NO_SHOW" },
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
 * Отмечает все подтверждённые начисления по конкретному отелю ЗА ВЫБРАННЫЙ ПЕРИОД (`from`..`to`)
 * как оплаченные (1 клик) — не перезаписывая закрытые прошлые месяцы и статус PROCESSING (C-5).
 */
export async function markHotelPayoutPaid(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const hotelId = String(formData.get("hotelId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  if (!hotelId) return;

  const parsedFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromStr)
    ? new Date(`${fromStr}T00:00:00+03:00`)
    : null;
  const parsedTo = /^\d{4}-\d{2}-\d{2}$/.test(toStr)
    ? new Date(`${toStr}T23:59:59+03:00`)
    : null;

  const shiftStartFilter =
    parsedFrom && parsedTo && !Number.isNaN(parsedFrom.getTime()) && !Number.isNaN(parsedTo.getTime())
      ? { gte: parsedFrom, lte: parsedTo }
      : undefined;

  await prisma.application.updateMany({
    where: {
      agencyId,
      status: "HIRED",
      supervisorConfirmedAt: { not: null },
      outcome: { not: "NO_SHOW" },
      payoutStatus: { not: "PROCESSING" },
      shift: {
        orgId: hotelId,
        ...(shiftStartFilter ? { shiftStart: shiftStartFilter } : {}),
      },
    },
    data: {
      payoutStatus: nextStatus,
    },
  });

  revalidatePath("/agency/finance");
}
