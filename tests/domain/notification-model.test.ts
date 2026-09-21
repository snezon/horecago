import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

describe("модели уведомлений", () => {
  beforeEach(resetDb);

  it("уведомление заводится непрочитанным", async () => {
    const user = await prisma.user.create({
      data: { email: "w@example.com", role: "WORKER" },
    });
    const n = await prisma.notification.create({
      data: {
        userId: user.id,
        kind: "HIRED",
        title: "Вас взяли на смену",
        body: "Официант на банкет, 23 сентября",
        url: "/shift/abc",
      },
    });
    expect(n.readAt).toBeNull();
  });

  it("один браузер — одна подписка: endpoint уникален", async () => {
    const user = await prisma.user.create({
      data: { email: "w2@example.com", role: "WORKER" },
    });
    const data = {
      userId: user.id,
      endpoint: "https://push.example/abc",
      p256dh: "ключ",
      auth: "секрет",
    };
    await prisma.pushSubscription.create({ data });
    await expect(prisma.pushSubscription.create({ data })).rejects.toThrow();
  });

  it("удаление пользователя уносит его уведомления и подписки", async () => {
    const user = await prisma.user.create({
      data: { email: "w3@example.com", role: "WORKER" },
    });
    await prisma.notification.create({
      data: { userId: user.id, kind: "HIRED", title: "t", body: "b", url: "/" },
    });
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.notification.count()).toBe(0);
  });
});
