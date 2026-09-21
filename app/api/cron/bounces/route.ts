import { NextRequest, NextResponse } from "next/server";
import { syncBounces } from "@/lib/domain/bounce-sync";

/**
 * Забирает отчёты о недоставке из ящика отправителя. Секрет обязателен — без
 * заданного CRON_SECRET ручка не работает вовсе.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "cron disabled" }, { status: 503 });
  }
  if (req.headers.get("x-cron-secret") !== secret) {
    return NextResponse.json({ error: "forbidden" }, { status: 401 });
  }

  const applied = await syncBounces(new Date());
  return NextResponse.json({ applied });
}
