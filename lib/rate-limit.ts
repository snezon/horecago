/**
 * Единый in-memory rate-limiter для API-маршрутов (защита от брутфорса,
 * перебора кодов организаций/ИНН и спама в Telegram/Jump/DaData).
 *
 * Ограничивает размер Map (`MAX_KEYS`), чтобы атака с тысяч случайных IP не
 * могла переполнить оперативную память процесса.
 */

const MAX_KEYS = 10_000;
const buckets = new Map<string, { timestamps: number[]; windowMs: number }>();

export function checkRateLimit(params: {
  key: string;
  windowMs: number;
  max: number;
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = buckets.get(params.key);
  const recent = (entry?.timestamps ?? []).filter((ts) => now - ts < params.windowMs);

  if (recent.length >= params.max) {
    buckets.set(params.key, { timestamps: recent, windowMs: params.windowMs });
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((params.windowMs - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  buckets.set(params.key, { timestamps: recent, windowMs: params.windowMs });

  if (buckets.size > MAX_KEYS) {
    // Сначала чистим истёкшие ключи, чтобы флуд не вытеснял активные лимиты других пользователей
    for (const [k, v] of buckets) {
      const latest = v.timestamps[v.timestamps.length - 1] ?? 0;
      if (now - latest >= v.windowMs) {
        buckets.delete(k);
      }
      if (buckets.size <= MAX_KEYS) break;
    }
    if (buckets.size > MAX_KEYS) {
      const firstKey = buckets.keys().next().value;
      if (firstKey !== undefined) buckets.delete(firstKey);
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function clientIpOf(req: Request): string {
  // Предпочитаем x-real-ip (выставляется реверс-прокси напрямую), либо правый хоп X-Forwarded-For,
  // чтобы клиент не мог подменить IP-лимит через произвольный заголовок X-Forwarded-For.
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "local";
}
