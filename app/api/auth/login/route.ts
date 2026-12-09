import { NextRequest, NextResponse } from "next/server";
import { createMagicLink, createSession, switchActiveWorkspace } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { attemptPasswordLogin } from "@/lib/domain/password-auth";
import { normalizeJoinCode, requestJoinByCode } from "@/lib/domain/workspace";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";
import { safeRelativePath } from "@/lib/safe-redirect";
import { isDisallowedPublicEmail } from "@/lib/format";
import { safeParseJson } from "@/lib/validation/primitives";

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const rl = checkRateLimit({
    key: `login:${clientIpOf(req)}`,
    windowMs: 10 * 60_000,
    max: 15,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "locked" }, { status: 429 });
  }

  const parsedBody = await safeParseJson<{
    email?: unknown;
    role?: unknown;
    password?: unknown;
    joinCode?: unknown;
    joinNote?: unknown;
    next?: unknown;
    intent?: unknown;
  }>(req);
  if (!parsedBody.ok) return parsedBody.response;
  const { email, role, password, joinCode, joinNote, next, intent } = parsedBody.data;
  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  }

  // UX-3: сброс забытого пароля прямо со страницы /login (нейтральный ответ без энумерации email)
  if (intent === "reset_password") {
    if (isDisallowedPublicEmail(email)) {
      return NextResponse.json({ error: "Укажите корректную почту" }, { status: 400 });
    }
    const normalizedEmail = email.toLowerCase().trim();
    const resetRl = checkRateLimit({
      key: `login-reset:${normalizedEmail}`,
      windowMs: 10 * 60_000,
      max: 3,
    });
    if (!resetRl.allowed) {
      return NextResponse.json({ error: "locked" }, { status: 429 });
    }
    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, role: true },
    });
    if (existingUser) {
      const magicRole =
        existingUser.role === "AGENCY"
          ? "AGENCY"
          : existingUser.role === "HR"
            ? "CLIENT"
            : "WORKER";
      const targetPath =
        existingUser.role === "AGENCY"
          ? "/agency/settings?password=reset_ready"
          : "/profile?password=reset_ready";
      const { url, delivery } = await createMagicLink(
        normalizedEmail,
        magicRole,
        undefined,
        30,
        targetPath,
        { purpose: "PASSWORD_RESET", targetUserId: existingUser.id },
      );
      if (!delivery.ok) {
        return NextResponse.json({ error: "mail" }, { status: 502 });
      }
      const exposeDevUrl = process.env.NODE_ENV === "development" && !process.env.SMTP_HOST;
      return NextResponse.json({
        ok: true,
        resetSent: true,
        url: exposeDevUrl ? url : undefined,
        deliveryId: delivery.deliveryId,
      });
    }
    return NextResponse.json({ ok: true, resetSent: true });
  }

  // Пароль задан — входим им, роль при этом не нужна: у существующего
  // аккаунта она уже есть, и спрашивать её значит дать лишний способ ошибиться.
  if (typeof password === "string" && password.length > 0) {
    const result = await attemptPasswordLogin(email, password);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason === "LOCKED" ? "locked" : "credentials" },
        { status: 401 },
      );
    }
    // Проверяем код организации ДО создания сессии (включая слишком короткие коды),
    // чтобы при опечатке пользователь не получал живую сессионную cookie на фоне ошибки 400/404.
    const rawJoinCode = typeof joinCode === "string" ? joinCode.trim() : "";
    let joinMessage: string | undefined;
    let switchOrgId: string | null = null;
    if (rawJoinCode.length > 0) {
      const normalized = normalizeJoinCode(rawJoinCode);
      if (normalized.length < 4) {
        return NextResponse.json({ error: "Введите корректный код организации" }, { status: 400 });
      }
      const joinRes = await requestJoinByCode({
        userId: result.userId,
        code: rawJoinCode,
        note: typeof joinNote === "string" ? joinNote : null,
      });
      if (!joinRes.ok) {
        return NextResponse.json({ error: joinRes.message }, { status: 404 });
      }
      joinMessage = joinRes.message;
      if (joinRes.status === "ALREADY_MEMBER" && joinRes.orgId) {
        switchOrgId = joinRes.orgId;
      }
    }

    await createSession(result.userId);
    if (switchOrgId) {
      const sw = await switchActiveWorkspace(switchOrgId);
      return NextResponse.json({
        ok: true,
        role: "SWITCHED",
        redirectTo: sw.redirectTo,
        joinMessage,
      });
    }

    const user = await prisma.user.findUnique({ where: { id: result.userId } });
    return NextResponse.json({ ok: true, role: user?.role ?? "WORKER", joinMessage });
  }

  const raw = String(role ?? "");
  const validRole =
    raw === "HR" ? "CLIENT" :
    raw === "AGENCY" || raw === "CLIENT" || raw === "WORKER" ? raw :
    undefined;
  // Без внятной роли ссылка раньше уходила пустой, а её получатель молча
  // становился работником — так заказчик и оказывался в кабинете соискателя.
  if (!validRole) {
    return NextResponse.json({ error: "role" }, { status: 400 });
  }
  if (isDisallowedPublicEmail(email)) {
    return NextResponse.json({ error: "Укажите корректную почту" }, { status: 400 });
  }

  // Защита от почтового флуда на конкретный email (per-email лимит на magic-link)
  const emailRl = checkRateLimit({
    key: `login-magic:${email.toLowerCase().trim()}`,
    windowMs: 10 * 60_000,
    max: 4,
  });
  if (!emailRl.allowed) {
    return NextResponse.json({ error: "locked" }, { status: 429 });
  }

  const safeNext = safeRelativePath(typeof next === "string" ? next : null);
  const { url, delivery } = await createMagicLink(email, validRole, undefined, undefined, safeNext);
  if (!delivery.ok) {
    return NextResponse.json({ error: "mail" }, { status: 502 });
  }
  const exposeDevUrl = process.env.NODE_ENV === "development" && !process.env.SMTP_HOST;
  return NextResponse.json({
    ok: true,
    url: exposeDevUrl ? url : undefined,
    deliveryId: delivery.deliveryId,
  });
}
