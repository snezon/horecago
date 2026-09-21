import { prisma } from "@/lib/db";
import { parseBounce, type ParsedBounce } from "@/lib/domain/bounce";
import { fetchUnseen } from "@/lib/imap";

const DAY_MS = 86_400_000;

/**
 * Отмечает письмо недоставленным.
 *
 * Основной ключ — Message-ID из заголовка References отчёта. Запасной, когда
 * его нет: самое свежее письмо на тот же адрес за последние сутки. Дальше
 * суток не ищем — связь стала бы гаданием.
 */
export async function applyBounce(
  bounce: ParsedBounce,
  now: Date = new Date(),
): Promise<boolean> {
  const byId = bounce.messageId
    ? await prisma.emailDelivery.findUnique({ where: { messageId: bounce.messageId } })
    : null;

  const row =
    byId ??
    (bounce.messageId || !bounce.recipient
      ? null
      : await prisma.emailDelivery.findFirst({
          where: {
            email: bounce.recipient.toLowerCase().trim(),
            createdAt: { gte: new Date(now.getTime() - DAY_MS) },
          },
          orderBy: { createdAt: "desc" },
        }));

  if (!row) return false;
  // Повторный отчёт о том же письме время отказа не двигает.
  if (row.status === "BOUNCED") return true;

  await prisma.emailDelivery.update({
    where: { id: row.id },
    data: {
      status: "BOUNCED",
      failureCode: bounce.code,
      failureText: bounce.diagnostic,
      remoteMta: bounce.remoteMta,
      bouncedAt: now,
    },
  });
  return true;
}

/** Забирает новые отчёты о недоставке и применяет их. */
export async function syncBounces(now: Date = new Date()): Promise<number> {
  let applied = 0;
  await fetchUnseen(async ({ source }) => {
    const parsed = parseBounce(source);
    if (!parsed) return;
    if (await applyBounce(parsed, now)) applied += 1;
  });
  return applied;
}
