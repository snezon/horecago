import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { cleanupExpiredAuthRecords, runDailyDigest } from "@/lib/domain/scheduled-alerts";

/**
 * POST /api/cron/daily-digest
 * Запускается ежедневно в 08:00 МСК (05:00 UTC):
 * - Утренняя сводка супервайзерам и HR «Кто сегодня выходит на смену»
 * - Предупреждения работнику и HR-агентству об истечении ЛМК за ≤14 дней
 * - Очистка просроченных сессий и старых magic-ссылок (>7 дней)
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("daily-digest", async () => {
    const now = new Date();
    const [digest, cleanup] = await Promise.all([
      runDailyDigest(now),
      cleanupExpiredAuthRecords(now),
    ]);
    return { ok: true, ...digest, ...cleanup };
  });
}
