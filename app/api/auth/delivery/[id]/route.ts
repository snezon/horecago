import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { explainBounce } from "@/lib/domain/bounce-reason";
import { syncBounces } from "@/lib/domain/bounce-sync";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";

// Внеочередной прогон не чаще раза в 15 секунд: экран входа опрашивает
// статус каждые несколько секунд, и ходить в чужой ящик на каждый запрос
// нельзя.
let lastSync = 0;
const SYNC_THROTTLE_MS = 15_000;

/**
 * Статус доставки письма для экрана входа.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const rl = checkRateLimit({
    key: `delivery-poll:${clientIpOf(req)}`,
    windowMs: 60_000,
    max: 40,
  });
  if (!rl.allowed) {
    return NextResponse.json({ status: "UNKNOWN" }, { status: 429 });
  }

  // Сначала проверяем существование записи, чтобы анонимные запросы с мусорными ID не дёргали IMAP
  let row = await prisma.emailDelivery.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ status: "UNKNOWN" });

  if (row.status !== "BOUNCED") {
    const now = Date.now();
    if (now - lastSync > SYNC_THROTTLE_MS) {
      lastSync = now;
      await Promise.race([
        syncBounces(new Date()),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]).catch(() => undefined);
      row = await prisma.emailDelivery.findUnique({ where: { id: params.id } });
    }
  }

  if (!row) return NextResponse.json({ status: "UNKNOWN" });
  if (row.status !== "BOUNCED") return NextResponse.json({ status: "SENT" });

  return NextResponse.json({
    status: "BOUNCED",
    reason: explainBounce(row.failureCode ?? "", row.failureText ?? ""),
  });
}
