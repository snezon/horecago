import { prisma } from "@/lib/db";
import { isSyntheticEmail } from "@/lib/format";

/**
 * Видит ли заказчик контакты соискателей.
 *
 * Открывает любое из двух:
 * — подтверждённый РЕАЛЬНЫЙ email (синтетические `@miniapp.horecago.local` не считаются),
 * — или подтверждённая вручную организация (`org.verified === true`).
 */
export async function canSeeWorkerContacts(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      emailVerifiedAt: true,
      memberships: { select: { org: { select: { verified: true } } } },
    },
  });
  if (!user) return false;
  if (user.emailVerifiedAt && !isSyntheticEmail(user.email)) return true;

  return user.memberships.some((m) => m.org.verified);
}

/**
 * 152-ФЗ: строгая проверка доступа сотрудника отеля к чувствительным ПДн исполнителей
 * (сканы паспортов/ЛМК, очередь СБ, выгрузки СБ и 1С, телефоны в аналитике).
 *
 * Требует подтверждённую реальную почту ИЛИ подтверждённую организацию (`org.verified`).
 */
export async function canAccessSensitiveWorkerPii(
  userId: string,
  orgId?: string | null,
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      emailVerifiedAt: true,
      memberships: { select: { orgId: true, org: { select: { verified: true } } } },
    },
  });
  if (!user) return false;
  if (user.emailVerifiedAt && !isSyntheticEmail(user.email)) return true;
  if (orgId) {
    return user.memberships.some((m) => m.orgId === orgId && m.org.verified);
  }
  return user.memberships.some((m) => m.org.verified);
}
