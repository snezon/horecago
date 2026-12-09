import { randomBytes } from "crypto";
import type { MagicLink } from "@prisma/client";
import { prisma } from "./db";
import { sendEmail } from "./email";
import { renderBrandedEmail } from "./email-template";
import { appUrl } from "./app-url";
import { safeRelativePath } from "./safe-redirect";

const LOGIN_TTL_MIN = 60;
// Приглашение агентства живёт неделю: аудитория смотрит почту в перерыв или
// вечером, обычных 60 минут не хватает — иначе агентство теряет человека.
export const INVITE_TTL_MIN = 60 * 24 * 7;

export function generateToken() {
  return randomBytes(32).toString("hex");
}

function ttlLabel(ttlMinutes: number) {
  return ttlMinutes > 60 * 24 ? "7 дней" : "60 минут";
}

// "HR" остаётся в объединении, пока Task 5 не переведёт вызовы на "CLIENT":
// без него сборка сломается между задачами.
export type MagicLinkPurpose = "LOGIN" | "EMAIL_CHANGE" | "REGISTER_VERIFY" | "PASSWORD_RESET";

export async function createMagicLink(
  email: string,
  role?: "WORKER" | "AGENCY" | "CLIENT" | "HR",
  agencyId?: string,
  ttlMinutes: number = LOGIN_TTL_MIN,
  nextPath?: string | null,
  opts?: { purpose?: MagicLinkPurpose; targetUserId?: string },
) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  const purpose: MagicLinkPurpose = opts?.purpose ?? "LOGIN";
  await prisma.magicLink.create({
    data: {
      email: email.toLowerCase().trim(),
      token,
      role,
      agencyId: agencyId ?? null,
      purpose,
      targetUserId: opts?.targetUserId ?? null,
      expiresAt,
    },
  });
  const safeNext = safeRelativePath(nextPath);
  const verifyPath = safeNext
    ? `/auth/verify?token=${token}&next=${encodeURIComponent(safeNext)}`
    : `/auth/verify?token=${token}`;
  const url = appUrl(verifyPath).toString();
  const isAgencyInvite = Boolean(agencyId);
  const isEmailChange = purpose === "EMAIL_CHANGE";
  const isRegisterVerify = purpose === "REGISTER_VERIFY";
  const isPasswordReset = purpose === "PASSWORD_RESET";
  const subject = isPasswordReset
    ? "Сброс пароля в Horeca.tech"
    : isEmailChange
      ? "Подтверждение смены почты в Horeca.tech"
      : isRegisterVerify
        ? "Подтвердите регистрацию аккаунта в Horeca.tech"
        : isAgencyInvite
          ? "Приглашение на платформу Horeca.tech"
          : "Подтверждение почты и вход в Horeca.tech";
  const { html, text } = renderBrandedEmail({
    badge: isPasswordReset
      ? "Сброс пароля"
      : isEmailChange
        ? "Смена почты"
      : isRegisterVerify
        ? "Регистрация"
        : isAgencyInvite
          ? "Приглашение"
          : "Подтверждение и вход",
    heading: isPasswordReset
      ? "Сброс пароля аккаунта"
      : isEmailChange
        ? "Подтвердите смену почты аккаунта"
      : isRegisterVerify
        ? "Подтвердите регистрацию аккаунта"
        : isAgencyInvite
          ? "Вас пригласили в Horeca.tech"
          : "Подтвердите почту и войдите в Horeca.tech",
    paragraphs: [
      isPasswordReset
        ? `Вы запросили сброс текущего пароля в Horeca.tech. Переход по кнопке ниже сбросит старый пароль, завершит остальные сессии и откроет форму задания нового пароля (ссылка действует ${ttlMinutes} мин.).`
        : isEmailChange
          ? `В существующем аккаунте Horeca.tech запрошена смена адреса электронной почты на этот адрес. Если это были вы — нажмите кнопку ниже (ссылка действует ${ttlMinutes} мин.). Все остальные активные сессии будут завершены.`
        : isRegisterVerify
          ? `На этот адрес зарегистрирован новый аккаунт Horeca.tech с паролем. Переход по кнопке ниже подтвердит почту и активирует созданный аккаунт (ссылка действует ${ttlLabel(ttlMinutes)}).`
          : isAgencyInvite
            ? `HR-агентство пригласило вас на платформу Horeca.tech. Перейдите по кнопке ниже, чтобы подтвердить профиль и видеть смены (ссылка действует ${ttlLabel(ttlMinutes)}).`
            : `Нажмите на кнопку ниже, чтобы подтвердить адрес электронной почты и войти в личный кабинет Horeca.tech. Ссылка действует ${ttlLabel(ttlMinutes)}.`,
    ],
    ctaLabel: isPasswordReset
      ? "Сбросить пароль"
      : isEmailChange
        ? "Подтвердить смену почты"
      : isRegisterVerify
        ? "Подтвердить регистрацию"
        : isAgencyInvite
          ? "Принять приглашение"
          : "Подтвердить и войти",
    ctaUrl: url,
    footnote: isPasswordReset
      ? "Если вы не запрашивали сброс пароля — НЕ нажимайте кнопку и просто удалите это письмо."
      : isEmailChange
        ? "Если вы не запрашивали смену почты — НЕ нажимайте кнопку и просто удалите это письмо."
      : isRegisterVerify
        ? "Если вы не регистрировались в Horeca.tech — НЕ нажимайте кнопку и просто удалите письмо."
        : "Если вы не запрашивали это письмо — просто проигнорируйте его.",
  });
  const delivery = await sendEmail(email, subject, html, text, "login");
  if (!process.env.SMTP_HOST && process.env.NODE_ENV !== "production") {
    console.log("\n=== MAGIC LINK ===");
    console.log(`To: ${email}`);
    console.log(`URL: ${url}`);
    console.log("==================\n");
  }
  return { token, url, delivery };
}

type ConsumeResult =
  | { link: MagicLink; reason: null }
  | { link: null; reason: "expired" | "used" | "unknown" };

/**
 * Атомарно погашает magic-link (защита от повторного использования при параллельных запросах)
 * и отличает «не найден / истёк» от «уже использован».
 */
export async function consumeMagicLink(token: string): Promise<ConsumeResult> {
  const now = new Date();
  const claimed = await prisma.magicLink.updateMany({
    where: { token, used: false, expiresAt: { gt: now } },
    data: { used: true },
  });
  const link = await prisma.magicLink.findUnique({ where: { token } });
  if (claimed.count === 1 && link) {
    return { link, reason: null };
  }
  if (!link) return { link: null, reason: "unknown" };
  if (link.used) return { link: null, reason: "used" };
  return { link: null, reason: "expired" };
}
