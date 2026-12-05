/**
 * Единый in-memory rate-limiter для API-маршрутов (защита от брутфорса,
 * перебора кодов организаций/ИНН и спама в Telegram/Jump/DaData).
 *
 * Ограничивает размер Map (`MAX_KEYS`), чтобы атака с тысяч случайных IP не
 * могла переполнить оперативную память процесса.
 */

const MAX_KEYS = 10_000;
const buckets = new Map<string, number[]>();

export function checkRateLimit(params: {
  key: string;
  windowMs: number;
  max: number;
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = buckets.get(params.key) ?? [];
  const recent = existing.filter((ts) => now - ts < params.windowMs);

  if (recent.length >= params.max) {
    buckets.set(params.key, recent);
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((params.windowMs - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  buckets.set(params.key, recent);

  if (buckets.size > MAX_KEYS) {
    // Удаляем самый старый ключ (Map сохраняет порядок вставки)
    const firstKey = buckets.keys().next().value;
    if (firstKey !== undefined) buckets.delete(firstKey);
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function clientIpOf(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "local"
  );
}
