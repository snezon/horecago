import { randomBytes } from "crypto";
import type { MagicLink } from "@prisma/client";
import { prisma } from "./db";
import { sendEmail } from "./email";
import { renderBrandedEmail } from "./email-template";
import { appUrl } from "./app-url";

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
export async function createMagicLink(
  email: string,
  role?: "WORKER" | "AGENCY" | "CLIENT" | "HR",
  agencyId?: string,
  ttlMinutes: number = LOGIN_TTL_MIN,
  nextPath?: string | null,
) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  await prisma.magicLink.create({
    data: {
      email: email.toLowerCase().trim(),
      token,
      role,
      agencyId: agencyId ?? null,
      expiresAt,
    },
  });
  const safeNext =
    nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//")
      ? nextPath
      : null;
  const verifyPath = safeNext
    ? `/auth/verify?token=${token}&next=${encodeURIComponent(safeNext)}`
    : `/auth/verify?token=${token}`;
  const url = appUrl(verifyPath).toString();
  const isAgencyInvite = Boolean(agencyId);
  const subject = isAgencyInvite
    ? "Приглашение на платформу Horeca.tech"
    : "Подтверждение почты и вход в Horeca.tech";
  const { html, text } = renderBrandedEmail({
    badge: isAgencyInvite ? "Приглашение" : "Подтверждение и вход",
    heading: isAgencyInvite
      ? "Вас пригласили в Horeca.tech"
      : "Подтвердите почту и войдите в Horeca.tech",
    paragraphs: [
      isAgencyInvite
        ? `HR-агентство пригласило вас на платформу Horeca.tech. Перейдите по кнопке ниже, чтобы подтвердить профиль и видеть смены (ссылка действует ${ttlLabel(ttlMinutes)}).`
        : `Нажмите на кнопку ниже, чтобы подтвердить адрес электронной почты и войти в личный кабинет Horeca.tech. Ссылка действует ${ttlLabel(ttlMinutes)}.`,
    ],
    ctaLabel: isAgencyInvite ? "Принять приглашение" : "Подтвердить и войти",
    ctaUrl: url,
    footnote: "Если вы не запрашивали это письмо — просто проигнорируйте его.",
  });
  const delivery = await sendEmail(email, subject, html, text, "login");
  if (!process.env.SMTP_HOST) {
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
 * Отличает «ссылки такой нет / истекла» от «уже использована» — на странице
 * входа это два разных сообщения, а не одна общая пустота.
 */
export async function consumeMagicLink(token: string): Promise<ConsumeResult> {
  const link = await prisma.magicLink.findUnique({ where: { token } });
  if (!link) return { link: null, reason: "unknown" };
  if (link.used) return { link: null, reason: "used" };
  if (link.expiresAt < new Date()) return { link: null, reason: "expired" };
  await prisma.magicLink.update({ where: { token }, data: { used: true } });
  return { link, reason: null };
}
