import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { generateAllAgencyMonthlySettlements } from "@/lib/domain/agency-settlements";

/**
 * POST /api/cron/agency-documents
 * Генерирует ежемесячные пакеты закрывающих документов (Отчёт агента PDF + УПД на комиссию 5% PDF/XML 5.03)
 * для всех HR-агентств за прошлый (или указанный в query `year`/`month`) календарный месяц.
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const yearParam = Number(searchParams.get("year") ?? "");
  const monthParam = Number(searchParams.get("month") ?? "");
  const force = searchParams.get("force") === "1";

  return runCronTask("agency-documents", async () => {
    const result = await generateAllAgencyMonthlySettlements({
      year: yearParam >= 2024 && yearParam <= 2100 ? yearParam : undefined,
      month: monthParam >= 1 && monthParam <= 12 ? monthParam : undefined,
      forceRefresh: force,
      notifyAgencies: true,
    });
    return { ok: true, ...result };
  });
}
