import webpush from "web-push";
import { prisma } from "@/lib/db";

const ALLOWED_PUSH_HOSTS_EXACT = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  ".push.services.mozilla.com",
  ".notify.windows.com",
  ".push.apple.com",
  ".push.opera.com",
  ".webpush.yandex.net",
];

/**
 * Строгий allowlist официальных WebPush-провайдеров (HTTPS, порт 443):
 * защищает от SSRF как по приватным IPv4/IPv6, так и через DNS-rebinding на произвольных доменах.
 */
export function isSafePushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    if (u.port && u.port !== "443") return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (ALLOWED_PUSH_HOSTS_EXACT.has(host)) return true;
    return ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length,
    );
  } catch {
    return false;
  }
}

let configuredVapidKey: string | null = null;

/**
 * Ключи задаются один раз (`npx web-push generate-vapid-keys`). Без них пуши
 * выключены целиком — как почта без SMTP_HOST: разработка не должна требовать
 * боевых секретов.
 */
function configure(): boolean {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:noreply@horecago.tech";
  if (!publicKey || !privateKey) return false;
  const fingerprint = `${subject}|${publicKey}|${privateKey}`;
  if (configuredVapidKey !== fingerprint) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configuredVapidKey = fingerprint;
  }
  return true;
}

/** Служба доставки говорит, что подписки больше нет. */
function isGone(error: unknown): boolean {
  const code = (error as { statusCode?: number })?.statusCode;
  return code === 404 || code === 410;
}

/**
 * Шлёт пуш на все подписки пользователя и возвращает число принявших.
 *
 * Мёртвые подписки удаляем сразу: без этого они копятся навсегда, и каждый
 * последующий пуш стоит лишних запросов к чужой службе.
 */
export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; url: string },
): Promise<number> {
  if (!configure()) return 0;

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId },
    take: 10,
  });
  const body = JSON.stringify(payload);
  let delivered = 0;

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      if (!isSafePushEndpoint(sub.endpoint)) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
        return;
      }
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          body,
          { timeout: 5000 },
        );
        delivered += 1;
      } catch (e) {
        if (isGone(e)) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
        } else {
          console.error("Пуш не доставлен:", sub.endpoint, e);
        }
      }
    }),
  );

  return delivered;
}
