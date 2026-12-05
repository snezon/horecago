"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { sendHotelMonthlyReport } from "@/lib/domain/monthly-report";

export async function sendMonthlyReportNowAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  const parsed = fromStr ? new Date(`${fromStr}T00:00:00`) : new Date();
  const baseDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

  const res = await sendHotelMonthlyReport({
    orgId: ctx.org.id,
    year: baseDate.getFullYear(),
    month: baseDate.getMonth() + 1,
    force: true,
  });

  const qs = new URLSearchParams();
  if (fromStr) qs.set("from", fromStr);
  if (toStr) qs.set("to", toStr);
  qs.set("reportSent", String(res.sent));
  redirect(`/hr/timesheet?${qs.toString()}`);
}
