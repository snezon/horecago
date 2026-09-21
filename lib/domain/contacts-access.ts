import { prisma } from "@/lib/db";

/**
 * Видит ли заказчик контакты соискателей.
 *
 * Ограничение точечное, а не «на всякий случай»: единственный настоящий вред
 * от регистрации на чужой корпоративный адрес — собрать под видом отеля
 * телефоны живых людей. Публиковать смены и нанимать неподтверждённый
 * заказчик может.
 *
 * Открывает любое из двух: подтверждённая почта или подтверждённая вручную
 * организация. Второе — ответ для корпоративной почты, до которой письмо не
 * дойдёт никогда, а человеческий разговор всё равно происходит.
 */
export async function canSeeWorkerContacts(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { memberships: { include: { org: true } } },
  });
  if (!user) return false;
  if (user.emailVerifiedAt) return true;

  return user.memberships.some((m) => m.org.verified);
}
