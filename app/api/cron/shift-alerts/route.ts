import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { runShiftAlerts } from "@/lib/domain/scheduled-alerts";

/**
 * POST /api/cron/shift-alerts
 * Запускается каждые 30 минут:
 * - Напоминание кандидату за 2–3 часа до смены
 * - Алерт HR при недоборе на смену за 2–12 часов до начала
 * - Напоминание супервайзеру о незакрытом чекауте >2 часов после окончания
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("shift-alerts", async () => {
    const result = await runShiftAlerts(new Date());
    return { ok: true, ...result };
  });
}
