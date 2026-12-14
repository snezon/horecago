import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { sendAllHotelsMonthlyReports } from "@/lib/domain/monthly-report";
import { generateAllAgencyMonthlySettlements } from "@/lib/domain/agency-settlements";

/**
 * POST /api/cron/monthly-report
 * Запускается 1-го числа каждого месяца (09:00 МСК):
 * 1) рассылает HR и супервайзерам отелей отчёт за прошлый месяц;
 * 2) автоматически генерирует ежемесячные пакеты закрывающих документов (Отчёт агента PDF + УПД на комиссию 5% PDF/XML 5.03)
 *    для всех HR-агентств и отправляет им уведомления.
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const yearParam = Number(searchParams.get("year") ?? "");
  const monthParam = Number(searchParams.get("month") ?? "");
  const force = searchParams.get("force") === "1";

  const year = yearParam >= 2024 && yearParam <= 2100 ? yearParam : undefined;
  const month = monthParam >= 1 && monthParam <= 12 ? monthParam : undefined;

  return runCronTask("monthly-report", async () => {
    const [hotelsReport, agencySettlements] = await Promise.all([
      sendAllHotelsMonthlyReports({ year, month, force }),
      generateAllAgencyMonthlySettlements({
        year,
        month,
        forceRefresh: force,
        notifyAgencies: true,
      }),
    ]);
    return { ok: true, ...hotelsReport, agencySettlements };
  });
}
