import { NextRequest, NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runDailyDigest } from "@/lib/domain/scheduled-alerts";

/**
 * POST /api/cron/daily-digest
 * Запускается ежедневно в 08:00 МСК (05:00 UTC):
 * - Утренняя сводка супервайзерам и HR «Кто сегодня выходит на смену»
 * - Предупреждения работнику и HR-агентству об истечении ЛМК за ≤14 дней
 */
export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const result = await runDailyDigest(new Date());
  return NextResponse.json({ ok: true, ...result });
}
