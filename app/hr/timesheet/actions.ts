"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { sendHotelMonthlyReport } from "@/lib/domain/monthly-report";
import { parseMskDateStart } from "@/lib/datetime";

export async function markDirectReceiptStatusAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const appId = String(formData.get("applicationId") ?? "").trim();
  const nextStatus = String(formData.get("status") ?? "") === "PAID" ? "PAID" : "READY";
  if (!appId) return;

  await prisma.application.updateMany({
    where: {
      id: appId,
      agencyId: null,
      status: "HIRED",
      shift: { orgId: ctx.org.id },
    },
    data: { payoutStatus: nextStatus },
  });

  revalidatePath("/hr/timesheet");
  revalidatePath("/hr/checkin");
}

export async function sendMonthlyReportNowAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  const baseDate = parseMskDateStart(fromStr) ?? new Date();
  const mskBase = new Date(baseDate.getTime() + 3 * 3_600_000);

  const res = await sendHotelMonthlyReport({
    orgId: ctx.org.id,
    year: mskBase.getUTCFullYear(),
    month: mskBase.getUTCMonth() + 1,
    force: true,
  });

  const qs = new URLSearchParams();
  if (fromStr) qs.set("from", fromStr);
  if (toStr) qs.set("to", toStr);
  qs.set("reportSent", String(res.sent));
  redirect(`/hr/timesheet?${qs.toString()}`);
}
