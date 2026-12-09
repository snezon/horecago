"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";

async function requireAgencyFinanceAdmin(userId: string, agencyId: string): Promise<boolean> {
  const membership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId, orgId: agencyId } },
    select: { role: true },
  });
  return membership?.role === "OWNER" || membership?.role === "ADMIN";
}

/**
 * Отмечает отдельное подтверждённое начисление как оплаченное или возвращает в «К оплате».
 * Доступно только владельцу/админу агентства.
 * Защищает статус PROCESSING от перезаписи и не требует shiftEnd <= now, если супервайзер уже подтвердил смену.
 */
export async function toggleApplicationPaid(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");
  if (!(await requireAgencyFinanceAdmin(user.id, agencyId))) return;

  const applicationId = String(formData.get("applicationId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  if (!applicationId) return;

  await prisma.application.updateMany({
    where: {
      id: applicationId,
      agencyId,
      status: "HIRED",
      ...(nextStatus === "PAID"
        ? {
            payoutStatus: { notIn: ["PROCESSING", "PAID"] },
            supervisorConfirmedAt: { not: null },
            outcome: { not: "NO_SHOW" },
          }
        : {
            // Возврат в READY разрешён только из PAID (нельзя перевести неподтверждённую/NO_SHOW смену)
            payoutStatus: "PAID",
          }),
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
  if (!(await requireAgencyFinanceAdmin(user.id, agencyId))) return;

  const hotelId = String(formData.get("hotelId") ?? "").trim();
  const nextStatus = formData.get("paid") === "1" ? "PAID" : "READY";
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  if (!hotelId) return;

  const parsedFrom = parseMskDateStart(fromStr);
  const parsedTo = parseMskDateEnd(toStr);
  // M-2: не откатываемся к обновлению всех прошлых месяцев при пустых/невалидных границах
  if (!parsedFrom || !parsedTo || parsedFrom.getTime() > parsedTo.getTime()) {
    return;
  }

  await prisma.application.updateMany({
    where: {
      agencyId,
      status: "HIRED",
      supervisorConfirmedAt: { not: null },
      outcome: { not: "NO_SHOW" },
      // FIN-7: при снятии отметки оплаты (paid=0 -> READY) откатываем только PAID, не трогая PENDING
      payoutStatus:
        nextStatus === "READY" ? "PAID" : { notIn: ["PROCESSING", "PAID"] },
      shift: {
        orgId: hotelId,
        status: { not: "CANCELLED" },
        shiftStart: { gte: parsedFrom, lte: parsedTo },
      },
    },
    data: {
      payoutStatus: nextStatus,
    },
  });

  revalidatePath("/agency/finance");
}
