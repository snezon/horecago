import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { sendAllHotelsMonthlyReports } from "@/lib/domain/monthly-report";

/**
 * POST /api/cron/monthly-report
 * Запускается 1-го числа каждого месяца (09:00 МСК) и рассылает HR и супервайзерам
 * отчёт за прошлый месяц (закрытые смены, часы, суммы) в Telegram, MAX и кабинет.
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const yearParam = Number(searchParams.get("year") ?? "");
  const monthParam = Number(searchParams.get("month") ?? "");
  const force = searchParams.get("force") === "1";

  return runCronTask("monthly-report", async () => {
    const result = await sendAllHotelsMonthlyReports({
      year: yearParam >= 2024 && yearParam <= 2100 ? yearParam : undefined,
      month: monthParam >= 1 && monthParam <= 12 ? monthParam : undefined,
      force,
    });
    return { ok: true, ...result };
  });
}
