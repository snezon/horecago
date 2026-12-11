import crypto from "crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/domain/access";
import { sendTelegramNotification } from "@/lib/telegram";

export const ADMIN_SESSION_COOKIE = "horecago_admin";
const ADMIN_SESSION_TTL_MS = 7 * 24 * 3_600_000; // 7 дней
const ADMIN_OTP_TTL_MS = 10 * 60_000; // 10 минут
const ADMIN_OTP_MAX_ATTEMPTS = 5;
const ADMIN_OTP_RESEND_COOLDOWN_MS = 20_000; // 20 секунд

function getAdminSecret(): string {
  const s = process.env.SESSION_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (s) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is required in production");
  }
  return "dev-insecure-admin-secret";
}

function hashOtpCode(email: string, code: string): string {
  return crypto
    .createHmac("sha256", getAdminSecret())
    .update(`admin-otp:${email.toLowerCase()}:${code}`)
    .digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function signAdminSessionToken(email: string, nowMs: number = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({
      email: email.trim().toLowerCase(),
      exp: nowMs + ADMIN_SESSION_TTL_MS,
    }),
    "utf8",
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAdminSecret())
    .update(`admin-session:${payload}`)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
): { email: string; exp: number } | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getAdminSecret())
    .update(`admin-session:${payload}`)
    .digest("base64url");
  if (!safeEqualHex(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.email !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs
    ) {
      return null;
    }
    const email = parsed.email.trim().toLowerCase();
    if (!isAdmin(email)) return null;
    return { email, exp: parsed.exp };
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<{ email: string } | null> {
  const raw = cookies().get(ADMIN_SESSION_COOKIE)?.value;
  const parsed = verifyAdminSessionToken(raw);
  return parsed ? { email: parsed.email } : null;
}

export function setAdminSessionCookie(email: string): void {
  const token = signAdminSessionToken(email);
  cookies().set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(ADMIN_SESSION_TTL_MS / 1000),
  });
}

export function clearAdminSessionCookie(): void {
  cookies().set(ADMIN_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function requestAdminOtp(
  rawEmail: string,
  deps?: {
    sendTelegram?: typeof sendTelegramNotification;
    now?: Date;
  },
): Promise<{ ok: true } | { ok: false; code: "NOT_ALLOWED" | "COOLDOWN" | "TELEGRAM_ERROR"; message: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !isAdmin(email)) {
    return {
      ok: false,
      code: "NOT_ALLOWED",
      message: "Этот email не имеет прав администратора платформы.",
    };
  }

  const now = deps?.now ?? new Date();
  const recent = await prisma.adminOtp.findFirst({
    where: {
      email,
      createdAt: { gte: new Date(now.getTime() - ADMIN_OTP_RESEND_COOLDOWN_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (recent) {
    return {
      ok: false,
      code: "COOLDOWN",
      message: "Код уже отправлен в Telegram. Подождите 20 секунд перед повторным запросом.",
    };
  }

  // Аннулируем старые неиспользованные коды
  await prisma.adminOtp.updateMany({
    where: { email, usedAt: null },
    data: { usedAt: now },
  });

  const code = String(crypto.randomInt(100000, 1000000));
  const otp = await prisma.adminOtp.create({
    data: {
      email,
      codeHash: hashOtpCode(email, code),
      expiresAt: new Date(now.getTime() + ADMIN_OTP_TTL_MS),
    },
  });

  const sendTg = deps?.sendTelegram ?? sendTelegramNotification;
  const tgRes = await sendTg(
    [
      `🔐 Код входа в админку Horeca.tech: ${code}`,
      "",
      `Email: ${email}`,
      "Действителен 10 минут. Если вход запрашивали не вы — проигнорируйте это сообщение.",
    ].join("\n"),
  );

  if (!tgRes.ok) {
    await prisma.adminOtp.update({
      where: { id: otp.id },
      data: { usedAt: now },
    });
    return {
      ok: false,
      code: "TELEGRAM_ERROR",
      message: tgRes.error || "Не удалось отправить код в Telegram-бот уведомлений.",
    };
  }

  return { ok: true };
}

export async function verifyAdminOtp(
  rawEmail: string,
  rawCode: string,
  now: Date = new Date(),
): Promise<{ ok: true; email: string } | { ok: false; message: string }> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.replace(/\D/g, "").trim();
  if (!email || !isAdmin(email) || code.length !== 6) {
    return { ok: false, message: "Введите корректный 6-значный код из Telegram." };
  }

  const record = await prisma.adminOtp.findFirst({
    where: {
      email,
      usedAt: null,
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!record) {
    return { ok: false, message: "Код не найден или истёк. Запросите новый код в Telegram." };
  }

  const expected = hashOtpCode(email, code);
  if (!safeEqualHex(record.codeHash, expected)) {
    const nextAttempts = record.attempts + 1;
    await prisma.adminOtp.update({
      where: { id: record.id },
      data: {
        attempts: nextAttempts,
        ...(nextAttempts >= ADMIN_OTP_MAX_ATTEMPTS ? { usedAt: now } : {}),
      },
    });
    return {
      ok: false,
      message:
        nextAttempts >= ADMIN_OTP_MAX_ATTEMPTS
          ? "Превышено число попыток. Запросите новый код в Telegram."
          : `Неверный код. Осталось попыток: ${ADMIN_OTP_MAX_ATTEMPTS - nextAttempts}.`,
    };
  }

  // Атомарно сжигаем одноразовый код
  const claimed = await prisma.adminOtp.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: now },
  });
  if (claimed.count === 0) {
    return { ok: false, message: "Код уже использован. Запросите новый." };
  }

  return { ok: true, email };
}
