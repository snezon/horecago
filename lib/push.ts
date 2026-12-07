import webpush from "web-push";
import { prisma } from "@/lib/db";

let configuredVapidKey: string | null = null;

/**
 * Ключи задаются один раз (`npx web-push generate-vapid-keys`). Без них пуши
 * выключены целиком — как почта без SMTP_HOST: разработка не должна требовать
 * боевых секретов.
 */
function configure(): boolean {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT ?? "mailto:noreply@horecago.tech";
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
  });
  const body = JSON.stringify(payload);
  let delivered = 0;

  for (const sub of subscriptions) {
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
        await prisma.pushSubscription.delete({ where: { id: sub.id } });
      } else {
        console.error("Пуш не доставлен:", sub.endpoint, e);
      }
    }
  }

  return delivered;
}
