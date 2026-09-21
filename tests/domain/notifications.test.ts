import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { unreadCount, listNotifications, markRead } from "@/lib/domain/notifications";

async function makeUser(email: string) {
  return prisma.user.create({ data: { email, role: "WORKER" } });
}

async function makeNotification(userId: string, title: string) {
  return prisma.notification.create({
    data: { userId, kind: "HIRED", title, body: "текст", url: "/shift/abc" },
  });
}

describe("раздел уведомлений", () => {
  beforeEach(resetDb);

  it("счётчик считает только непрочитанные и только свои", async () => {
    const mine = await makeUser("mine@example.com");
    const other = await makeUser("other@example.com");
    await makeNotification(mine.id, "первое");
    const second = await makeNotification(mine.id, "второе");
    await makeNotification(other.id, "чужое");
    await markRead(mine.id, second.id);

    expect(await unreadCount(mine.id)).toBe(1);
  });

  it("список идёт от свежих к старым", async () => {
    const user = await makeUser("list@example.com");
    await makeNotification(user.id, "старое");
    await new Promise((r) => setTimeout(r, 5));
    await makeNotification(user.id, "свежее");

    const list = await listNotifications(user.id);

    expect(list[0]!.title).toBe("свежее");
  });

  it("пометка прочитанным идемпотентна", async () => {
    // Второй переход по тому же уведомлению не должен двигать время прочтения.
    const user = await makeUser("read@example.com");
    const n = await makeNotification(user.id, "одно");

    await markRead(user.id, n.id, new Date(2026, 8, 21, 10, 0));
    await markRead(user.id, n.id, new Date(2026, 8, 21, 12, 0));

    const after = await prisma.notification.findUnique({ where: { id: n.id } });
    expect(after!.readAt!.getHours()).toBe(10);
  });

  it("чужое уведомление пометить нельзя", async () => {
    const owner = await makeUser("owner@example.com");
    const stranger = await makeUser("stranger@example.com");
    const n = await makeNotification(owner.id, "чужое");

    await markRead(stranger.id, n.id);

    const after = await prisma.notification.findUnique({ where: { id: n.id } });
    expect(after!.readAt).toBeNull();
  });
});
