"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { mskYmd } from "@/lib/datetime";

/**
 * Создаёт безналичный счёт на пополнение депозитного баланса отеля для выплат
 * внешним исполнителям (НПД · Jump.Finance).
 *
 * ВАЖНО: этот action ТОЛЬКО формирует счёт в статусе `AWAITING_BANK`.
 * Зачисление средств на `Org.directBalanceRub` происходит строго автоматически
 * после подтверждения поступления по API банка (ручной отметки зачисления нет).
 */
export async function createDepositInvoiceAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const rawAmount = Number(String(formData.get("amountRub") ?? "").replace(/[^\d]/g, ""));
  const amountRub = Number.isFinite(rawAmount) ? Math.round(rawAmount) : 0;
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();

  if (amountRub < 5_000 || amountRub > 50_000_000) {
    const qs = new URLSearchParams();
    if (fromStr) qs.set("from", fromStr);
    if (toStr) qs.set("to", toStr);
    qs.set("depositError", "amount");
    redirect(`/hr/finance?${qs.toString()}`);
  }

  const today = mskYmd(new Date()).replace(/-/g, "");
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  const invoiceNumber = `DEP-${today}-${suffix}`;

  const created = await prisma.hotelDepositInvoice.create({
    data: {
      orgId: ctx.org.id,
      invoiceNumber,
      amountRub,
      status: "AWAITING_BANK",
      createdByUserId: user.id,
    },
    select: { id: true },
  });

  revalidatePath("/hr/finance");
  const qs = new URLSearchParams();
  if (fromStr) qs.set("from", fromStr);
  if (toStr) qs.set("to", toStr);
  qs.set("depositCreated", created.id);
  redirect(`/hr/finance?${qs.toString()}`);
}

/**
 * Удаляет неоплаченный счёт на пополнение депозита (`AWAITING_BANK`).
 * Уже зачисленные по выписке банка счета (`CREDITED`) удалять нельзя.
 */
export async function deleteDepositInvoiceAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const invoiceId = String(formData.get("invoiceId") ?? "").trim();
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();

  if (invoiceId) {
    await prisma.hotelDepositInvoice.deleteMany({
      where: {
        id: invoiceId,
        orgId: ctx.org.id,
        status: "AWAITING_BANK",
      },
    });
  }

  revalidatePath("/hr/finance");
  const qs = new URLSearchParams();
  if (fromStr) qs.set("from", fromStr);
  if (toStr) qs.set("to", toStr);
  redirect(`/hr/finance${qs.toString() ? `?${qs.toString()}` : ""}`);
}
