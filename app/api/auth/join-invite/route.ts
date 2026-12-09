import { NextRequest, NextResponse } from "next/server";
import { createMagicLink, createSession } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { isAdmin } from "@/lib/domain/access";
import { attemptPasswordLogin } from "@/lib/domain/password-auth";
import { redeemOrgInvite, redeemOrgInviteInTx } from "@/lib/domain/workspace";
import { hashPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";
import { isDisallowedPublicEmail } from "@/lib/format";

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const rl = checkRateLimit({
    key: `join-invite:${clientIpOf(req)}`,
    windowMs: 10 * 60_000,
    max: 20,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много попыток. Попробуйте через несколько минут." },
      { status: 429 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const token = String(body.token ?? "").trim();
  const mode = String(body.mode ?? "register");
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const name = String(body.name ?? "").trim().slice(0, 120) || null;

  if (!token) {
    return NextResponse.json({ error: "Отсутствует токен приглашения." }, { status: 400 });
  }
  if (!email || isDisallowedPublicEmail(email)) {
    return NextResponse.json({ error: "Укажите корректный email." }, { status: 400 });
  }

  const invite = await prisma.orgInvite.findUnique({
    where: { token },
    include: { org: { select: { id: true, name: true, type: true } } },
  });
  if (!invite) {
    return NextResponse.json({ error: "Ссылка-приглашение не найдена." }, { status: 404 });
  }
  if (invite.expiresAt < new Date()) {
    return NextResponse.json(
      { error: "Срок действия ссылки истёк — попросите руководителя создать новую." },
      { status: 410 },
    );
  }
  if (invite.usedCount >= invite.maxUses) {
    return NextResponse.json(
      { error: "Эта ссылка-приглашение уже использована." },
      { status: 410 },
    );
  }

  const nextPath = `/join/${encodeURIComponent(token)}`;
  const targetRole = invite.org.type === "AGENCY" ? "AGENCY" : "HR";
  const magicRole = invite.org.type === "AGENCY" ? "AGENCY" : "CLIENT";
  const redirectTo = targetRole === "AGENCY" ? "/agency/shifts" : "/hr";

  if (mode === "magic") {
    const emailRl = checkRateLimit({
      key: `join-invite-email:${email}`,
      windowMs: 10 * 60_000,
      max: 3,
    });
    if (!emailRl.allowed) {
      return NextResponse.json(
        { error: "Ссылка уже отправлялась на этот адрес. Подождите несколько минут." },
        { status: 429 },
      );
    }
    const { url, delivery } = await createMagicLink(email, magicRole, undefined, undefined, nextPath);
    if (!delivery.ok) {
      return NextResponse.json(
        { error: "Не удалось отправить письмо. Проверьте адрес почты." },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      magicSent: true,
      message: `Мы отправили ссылку для входа на ${email}. Перейдите по ней — вы сразу попадёте в «${invite.org.name}».`,
      url: process.env.NODE_ENV === "development" && !process.env.SMTP_HOST ? url : undefined,
    });
  }

  if (mode === "login") {
    if (!password) {
      return NextResponse.json({ error: "Введите пароль." }, { status: 400 });
    }
    const auth = await attemptPasswordLogin(email, password);
    if (!auth.ok) {
      return NextResponse.json(
        {
          error:
            auth.reason === "LOCKED"
              ? "Слишком много попыток. Подождите 15 минут или войдите по ссылке на почту."
              : "Неверная почта или пароль. Если вы раньше входили по ссылке из письма и ещё не задавали пароль — нажмите «Войти по ссылке на почту» ниже.",
        },
        { status: 401 },
      );
    }

    const res = await redeemOrgInvite({ userId: auth.userId, token });
    if (!res.ok || !res.orgId) {
      return NextResponse.json({ error: res.error ?? "Не удалось принять приглашение." }, { status: 400 });
    }

    await prisma.user.update({
      where: { id: auth.userId },
      data: { role: targetRole },
    });
    await createSession(auth.userId, res.orgId);
    return NextResponse.json({ ok: true, redirectTo });
  }

  // mode === "register": приглашённый задаёт свой пароль и сразу входит в команду
  if (password.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `Пароль должен быть не короче ${MIN_PASSWORD_LENGTH} символов.` },
      { status: 400 },
    );
  }

  const existing = await prisma.user.findUnique({ where: { email } });

  const sendNeutralMagicLink = async () => {
    const emailRl = checkRateLimit({
      key: `join-invite-email:${email}`,
      windowMs: 10 * 60_000,
      max: 3,
    });
    if (!emailRl.allowed) {
      return NextResponse.json(
        { error: "Ссылка уже отправлялась на этот адрес. Подождите несколько минут." },
        { status: 429 },
      );
    }
    const { url, delivery } = await createMagicLink(email, magicRole, undefined, undefined, nextPath);
    if (!delivery.ok) {
      return NextResponse.json(
        { error: "Не удалось отправить письмо для подтверждения почты." },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      magicSent: true,
      message: `Мы отправили ссылку для подтверждения на ${email}. Перейдите по ней, чтобы присоединиться к «${invite.org.name}».`,
      url: process.env.NODE_ENV === "development" && !process.env.SMTP_HOST ? url : undefined,
    });
  };

  if (existing) {
    // Если аккаунт уже есть и введён верный действующий пароль — сразу пускаем в организацию.
    if (existing.passwordHash) {
      const auth = await attemptPasswordLogin(email, password);
      if (auth.ok) {
        const res = await redeemOrgInvite({ userId: existing.id, token });
        if (!res.ok || !res.orgId) {
          return NextResponse.json(
            { error: res.error ?? "Не удалось принять приглашение." },
            { status: 400 },
          );
        }
        await prisma.user.update({
          where: { id: existing.id },
          data: { role: targetRole, ...(name && !existing.name ? { name } : {}) },
        });
        await createSession(existing.id, res.orgId);
        return NextResponse.json({ ok: true, redirectTo });
      }
    }
    // Не раскрываем, зарегистрирован ли email, есть ли у него пароль и т.п. — шлём нейтральную ссылку.
    return sendNeutralMagicLink();
  }

  if (isAdmin(email)) {
    // Не раскрываем принадлежность адреса к ADMIN_EMAILS — шлём такую же ссылку подтверждения.
    return sendNeutralMagicLink();
  }

  const passwordHash = await hashPassword(password);
  let createdResult: { userId: string; orgId: string } | null = null;
  let redeemError: string | null = null;

  try {
    await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email,
          name,
          role: targetRole,
          passwordHash,
          emailVerifiedAt: null,
        },
      });
      const res = await redeemOrgInviteInTx(tx, { userId: newUser.id, token });
      if (!res.ok || !res.orgId) {
        redeemError = res.error ?? "Не удалось принять приглашение.";
        throw new Error("INVITE_REDEEM_FAILED");
      }
      createdResult = { userId: newUser.id, orgId: res.orgId };
    });
  } catch (err) {
    if (redeemError) {
      return NextResponse.json({ error: redeemError }, { status: 400 });
    }
    throw err;
  }

  const finalCreated = createdResult as unknown as { userId: string; orgId: string };
  await createMagicLink(email, magicRole, undefined, undefined, redirectTo, {
    purpose: "REGISTER_VERIFY",
    targetUserId: finalCreated.userId,
  }).catch(() => {});

  await createSession(finalCreated.userId, finalCreated.orgId);
  return NextResponse.json({ ok: true, redirectTo });
}
