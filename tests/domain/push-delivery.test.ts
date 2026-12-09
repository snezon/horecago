import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}));

const { sendPushToUser } = await import("@/lib/push");

async function userWithSubscription(endpoint: string) {
  const user = await prisma.user.create({
    data: { email: `${endpoint.slice(-6)}@example.com`, role: "WORKER" },
  });
  await prisma.pushSubscription.create({
    data: { userId: user.id, endpoint, p256dh: "ключ", auth: "секрет" },
  });
  return user;
}

const PAYLOAD = { title: "Вас взяли", body: "Смена завтра", url: "/shift/abc" };

describe("sendPushToUser", () => {
  beforeEach(async () => {
    await resetDb();
    sendNotification.mockReset();
    sendNotification.mockResolvedValue({ statusCode: 201 });
    process.env.VAPID_PUBLIC_KEY = "публичный";
    process.env.VAPID_PRIVATE_KEY = "приватный";
    process.env.VAPID_SUBJECT = "mailto:noreply@horecago.tech";
  });

  it("шлёт на каждую подписку пользователя", async () => {
    const user = await userWithSubscription("https://fcm.googleapis.com/fcm/send/aaaaaa");
    await prisma.pushSubscription.create({
      data: { userId: user.id, endpoint: "https://fcm.googleapis.com/fcm/send/bbbbbb", p256dh: "к", auth: "с" },
    });

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(2);
  });

  it("мёртвую подписку удаляет, а не копит вечно", async () => {
    const user = await userWithSubscription("https://fcm.googleapis.com/fcm/send/cccccc");
    sendNotification.mockRejectedValue({ statusCode: 410 });

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(0);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it("временный сбой подписку не трогает", async () => {
    // 500 — это беда службы доставки, а не отписка пользователя.
    const user = await userWithSubscription("https://fcm.googleapis.com/fcm/send/dddddd");
    sendNotification.mockRejectedValue({ statusCode: 500 });

    await sendPushToUser(user.id, PAYLOAD);

    expect(await prisma.pushSubscription.count()).toBe(1);
  });

  it("без ключей VAPID пуши выключены целиком", async () => {
    const user = await userWithSubscription("https://fcm.googleapis.com/fcm/send/eeeeee");
    delete process.env.VAPID_PUBLIC_KEY;

    const sent = await sendPushToUser(user.id, PAYLOAD);

    expect(sent).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
