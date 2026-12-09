import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

export type LoginResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "BAD_CREDENTIALS" | "LOCKED" };

function normalize(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Вход по паролю.
 *
 * Несуществующий адрес, адрес без пароля и неверный пароль отвечают одинаково:
 * разные ответы показывали бы, какие адреса заведены и у каких есть пароль.
 *
 * Блокировка касается только пароля. Магическая ссылка продолжает работать
 * всегда — иначе любой, знающий чужой адрес, лишал бы его доступа пятью
 * попытками.
 */
export async function attemptPasswordLogin(
  email: string,
  password: string,
  now: Date = new Date(),
): Promise<LoginResult> {
  const user = await prisma.user.findUnique({ where: { email: normalize(email) } });
  if (!user || !user.passwordHash) return { ok: false, reason: "BAD_CREDENTIALS" };

  if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
    return { ok: false, reason: "LOCKED" };
  }

  if (await verifyPassword(password, user.passwordHash)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
    return { ok: true, userId: user.id };
  }

  const failed = user.failedLogins + 1;
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLogins: failed,
      lockedUntil:
        failed >= MAX_FAILED_LOGINS
          ? new Date(now.getTime() + LOCK_MINUTES * 60_000)
          : null,
    },
  });
  return { ok: false, reason: "BAD_CREDENTIALS" };
}

/**
 * Задать или сменить пароль. Текущий спрашиваем обязательно, когда он уже
 * есть: сессия может быть чужой.
 */
export async function setPassword(
  userId: string,
  password: string,
  currentPassword: string | null,
  keepSessionToken?: string | null,
): Promise<"OK" | "TOO_SHORT" | "WRONG_CURRENT" | "NOT_FOUND"> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return "NOT_FOUND";

  if (user.passwordHash) {
    const ok = await verifyPassword(currentPassword ?? "", user.passwordHash);
    if (!ok) return "WRONG_CURRENT";
  }

  if (password.length < MIN_PASSWORD_LENGTH) return "TOO_SHORT";

  const nextHash = await hashPassword(password);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: nextHash,
        failedLogins: 0,
        lockedUntil: null,
      },
    }),
    // Отзываем все прочие активные сессии пользователя при смене пароля
    prisma.session.deleteMany({
      where: {
        userId,
        ...(keepSessionToken ? { token: { not: keepSessionToken } } : {}),
      },
    }),
  ]);
  return "OK";
}

/** Снять пароль. Вход остаётся по магической ссылке. */
export async function removePassword(
  userId: string,
  currentPassword: string,
  keepSessionToken?: string | null,
): Promise<"OK" | "WRONG_CURRENT" | "NOT_FOUND"> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return "NOT_FOUND";
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    return "WRONG_CURRENT";
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash: null, failedLogins: 0, lockedUntil: null },
    }),
    prisma.session.deleteMany({
      where: {
        userId,
        ...(keepSessionToken ? { token: { not: keepSessionToken } } : {}),
      },
    }),
  ]);
  return "OK";
}
