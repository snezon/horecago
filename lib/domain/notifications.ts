import type { Notification } from "@prisma/client";
import { prisma } from "@/lib/db";

export async function createNotification(input: {
  userId: string;
  kind: string;
  title: string;
  body: string;
  url: string;
}): Promise<Notification> {
  return prisma.notification.create({
    data: {
      userId: input.userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      url: input.url,
    },
  });
}

/** Считаем запросом, а не выборкой записей: в шапке нужно только число. */
export async function unreadCount(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

export async function listNotifications(
  userId: string,
  limit = 50,
): Promise<Notification[]> {
  return prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

/**
 * Помечает прочитанным. Идемпотентна: повторный переход по уведомлению не
 * двигает время прочтения, а владелец проверяется условием — чужую запись
 * пометить нельзя.
 */
export async function markRead(
  userId: string,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: now },
  });
}
