import crypto from "crypto";
import { NextResponse } from "next/server";

/**
 * Проверка секретного заголовка `x-cron-secret` в постоянном времени
 * (`timingSafeEqual`) для защиты планировщика от timing-атак.
 */
export function verifyCronRequest(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "cron disabled" }, { status: 503 });
  }
  const provided = req.headers.get("x-cron-secret") ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "forbidden" }, { status: 401 });
  }
  return null;
}
