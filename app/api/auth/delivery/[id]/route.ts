import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { explainBounce } from "@/lib/domain/bounce-reason";
import { syncBounces } from "@/lib/domain/bounce-sync";

// Внеочередной прогон не чаще раза в 15 секунд: экран входа опрашивает
// статус каждые несколько секунд, и ходить в чужой ящик на каждый запрос
// нельзя.
let lastSync = 0;
const SYNC_THROTTLE_MS = 15_000;

/**
 * Статус доставки письма для экрана входа.
 *
 * Отдаём только статус и причину: `id` неугадываем, но посторонний всё равно
 * не должен узнать ни адрес, ни тем более ссылку входа.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const now = Date.now();
  if (now - lastSync > SYNC_THROTTLE_MS) {
    lastSync = now;
    // Ждать чужой сервер дольше пяти секунд экран входа не должен.
    await Promise.race([
      syncBounces(new Date()),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]).catch(() => undefined);
  }

  const row = await prisma.emailDelivery.findUnique({ where: { id: params.id } });
  if (!row) return NextResponse.json({ status: "UNKNOWN" });

  if (row.status !== "BOUNCED") return NextResponse.json({ status: "SENT" });

  return NextResponse.json({
    status: "BOUNCED",
    reason: explainBounce(row.failureCode ?? "", row.failureText ?? ""),
    raw: row.failureText,
  });
}
