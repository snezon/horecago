import { prisma } from "@/lib/db";
import { hashPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";
import { createMagicLink } from "@/lib/auth-token";
import { userRoleFor } from "@/lib/domain/signup";
import { isAdmin } from "@/lib/domain/access";
import { isDisallowedPublicEmail } from "@/lib/format";

const RESEND_COOLDOWN_MS = 60_000;

export type RegisterResult =
  | { ok: true; userId: string | null }
  | { ok: false; reason: "TOO_SHORT" | "BAD_ROLE" | "BAD_EMAIL" };

function normalize(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Регистрация с паролем.
 *
 * Разрывает круг «чтобы задать пароль, надо войти; чтобы войти, нужно письмо»:
 * там, где корпоративная почта режет письма, человек иначе не попадает внутрь
 * вовсе. Письмо становится подтверждением владения адресом, а не условием
 * доступа.
 *
 * На занятый адрес аккаунт не заводим и о его существовании не сообщаем —
 * ответ тот же, что при успехе. Это и защита от перебора адресов, и путь
 * возврата для того, кто забыл, что уже регистрировался.
 */
export async function registerWithPassword(
  email: string,
  password: string,
  role: string,
  now: Date = new Date(),
): Promise<RegisterResult> {
  const valid = role === "WORKER" || role === "AGENCY" || role === "CLIENT" || role === "HR";
  if (!valid) return { ok: false, reason: "BAD_ROLE" };
  if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, reason: "TOO_SHORT" };

  const normalized = normalize(email);
  if (isDisallowedPublicEmail(normalized)) {
    return { ok: false, reason: "BAD_EMAIL" };
  }
  const existing = await prisma.user.findUnique({ where: { email: normalized } });

  // Не создаём парольный аккаунт на занятый адрес или адрес из ADMIN_EMAILS —
  // шлём обычную ссылку входа без раскрытия статуса адреса.
  if (existing || isAdmin(normalized)) {
    await createMagicLink(normalized, role as never);
    return { ok: true, userId: null };
  }

  const user = await prisma.user.create({
    data: {
      email: normalized,
      role: userRoleFor(role),
      passwordHash: await hashPassword(password),
    },
  });

  // Помечаем ссылку как REGISTER_VERIFY для этого user.id:
  // независимый вход по LOGIN-ссылке сбросит неподтверждённый пароль (защита от pre-takeover).
  await createMagicLink(normalized, role as never, undefined, undefined, undefined, {
    purpose: "REGISTER_VERIFY",
    targetUserId: user.id,
  });

  return { ok: true, userId: user.id };
}

/**
 * Можно ли отправить подтверждение ещё раз. Отдельного поля не заводим:
 * последняя магическая ссылка на адрес и есть отметка времени.
 */
export async function canResendVerification(
  email: string,
  now: Date = new Date(),
): Promise<boolean> {
  const last = await prisma.magicLink.findFirst({
    where: { email: normalize(email) },
    orderBy: { createdAt: "desc" },
  });
  if (!last) return true;
  return now.getTime() - last.createdAt.getTime() >= RESEND_COOLDOWN_MS;
}
