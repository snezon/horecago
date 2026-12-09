import { NextRequest, NextResponse } from "next/server";
import { consumeMagicLink, createSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  resolveSignupTarget,
  resolveRoleChange,
  isBlankAccount,
  userRoleFor,
} from "@/lib/domain/signup";
import { acceptPendingInvites } from "@/lib/domain/representation";
import { redeemOrgInvite } from "@/lib/domain/workspace";
import { appUrl } from "@/lib/app-url";
import { verifySameOriginRequest } from "@/lib/csrf";
import { safeRelativePath } from "@/lib/safe-redirect";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function redirect303(path: string): NextResponse {
  return NextResponse.redirect(appUrl(path), 303);
}

/**
 * HEAD/GET не расходуют одноразовый токен (защита от почтовых антивирусов и префетчеров,
 * которые переходят по ссылкам из писем раньше пользователя).
 */
export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")?.trim() || "";
  const nextPath = safeRelativePath(req.nextUrl.searchParams.get("next"));
  const targetOrgId = req.nextUrl.searchParams.get("orgId")?.trim() || "";
  if (!token) return NextResponse.redirect(appUrl("/login"));

  // Только чтение: не помечаем ссылку использованной на GET
  const link = await prisma.magicLink.findUnique({
    where: { token },
    select: { email: true, purpose: true, used: true, expiresAt: true },
  });
  if (!link) return NextResponse.redirect(appUrl("/login?error=expired"));
  if (link.used) return NextResponse.redirect(appUrl("/login?error=used"));
  if (link.expiresAt < new Date()) return NextResponse.redirect(appUrl("/login?error=expired"));

  const isEmailChange = link.purpose === "EMAIL_CHANGE";
  const isRegisterVerify = link.purpose === "REGISTER_VERIFY";
  const isPasswordReset = link.purpose === "PASSWORD_RESET";
  const pageTitle = isPasswordReset
    ? "Сброс пароля"
    : isEmailChange
      ? "Подтвердите смену почты"
      : isRegisterVerify
        ? "Подтвердите регистрацию"
        : "Подтвердите вход";
  const pageDesc = isPasswordReset
    ? `Нажмите кнопку ниже, чтобы сбросить старый пароль для аккаунта <span class="email">${escapeHtml(link.email)}</span> и задать новый. Если вы не запрашивали сброс пароля — закройте эту страницу.`
    : isEmailChange
      ? `Нажмите кнопку ниже, чтобы привязать адрес <span class="email">${escapeHtml(link.email)}</span> к существующему аккаунту Horeca.tech. Если вы не запрашивали смену почты — закройте эту страницу.`
      : isRegisterVerify
        ? `Нажмите кнопку ниже, чтобы подтвердить почту <span class="email">${escapeHtml(link.email)}</span> и активировать новый аккаунт с паролем. Если вы не регистрировались — закройте эту страницу.`
        : `Нажмите кнопку ниже, чтобы войти под адресом <span class="email">${escapeHtml(link.email)}</span>.`;
  const buttonText = isPasswordReset
    ? "Сбросить пароль"
    : isEmailChange
      ? "Подтвердить смену почты"
      : isRegisterVerify
        ? "Подтвердить регистрацию"
        : "Войти в Horeca.tech";

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${escapeHtml(pageTitle)} — Horeca.tech</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#111;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px;}
    .card{width:100%;max-width:420px;border:1px solid rgba(0,0,0,.08);border-radius:20px;padding:32px;box-sizing:border-box;text-align:center;}
    .brand{font-size:15px;font-weight:700;letter-spacing:-.02em;margin-bottom:20px;}
    h1{font-size:22px;font-weight:600;margin:0 0 8px;letter-spacing:-.02em;}
    p{font-size:14px;color:rgba(0,0,0,.6);margin:0 0 24px;line-height:1.5;}
    .email{color:#111;font-weight:500;word-break:break-all;}
    button{width:100%;border:0;border-radius:9999px;background:#111;color:#fff;font-size:15px;font-weight:500;padding:13px 20px;cursor:pointer;}
    button:hover{background:#27272a;}
    .note{margin-top:16px;font-size:12px;color:rgba(0,0,0,.45);}
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">Horeca.tech</div>
    <h1>${escapeHtml(pageTitle)}</h1>
    <p>${pageDesc}</p>
    <form method="POST" action="/auth/verify">
      <input type="hidden" name="token" value="${escapeHtml(token)}" />
      ${nextPath ? `<input type="hidden" name="next" value="${escapeHtml(nextPath)}" />` : ""}
      ${targetOrgId ? `<input type="hidden" name="orgId" value="${escapeHtml(targetOrgId)}" />` : ""}
      <button type="submit">${escapeHtml(buttonText)}</button>
    </form>
    <div class="note">Одноразовая ссылка защищена от автоматических почтовых сканеров.</div>
  </main>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export async function POST(req: NextRequest) {
  // Fail-closed защита от cross-site form POST (H-2)
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) {
    return redirect303("/login?error=expired");
  }

  let token = "";
  let nextRaw: string | null = null;
  let targetOrgId: string | null = null;

  try {
    const fd = await req.formData();
    token = String(fd.get("token") ?? "").trim();
    const n = fd.get("next");
    nextRaw = typeof n === "string" ? n : null;
    const o = fd.get("orgId");
    targetOrgId = typeof o === "string" && o.trim() ? o.trim() : null;
  } catch {
    return redirect303("/login");
  }

  const nextPath = safeRelativePath(nextRaw);
  if (!token) return redirect303("/login");

  const { link, reason } = await consumeMagicLink(token);
  if (!link) {
    const error = reason === "used" ? "used" : "expired";
    return redirect303(`/login?error=${error}`);
  }

  const include = {
    hrProfile: true,
    workerProfile: true,
    _count: { select: { memberships: true, representations: true } },
  } as const;

  let user = null as Awaited<ReturnType<typeof prisma.user.findUnique<{
    where: { email: string };
    include: typeof include;
  }>>>;

  // UX-3: Сброс забытого пароля по одноразовой ссылке purpose === "PASSWORD_RESET"
  if (link.purpose === "PASSWORD_RESET") {
    if (!link.targetUserId) {
      return redirect303("/login?error=expired");
    }
    const targetOwner = await prisma.user.findUnique({
      where: { id: link.targetUserId },
      include,
    });
    if (!targetOwner || targetOwner.email.toLowerCase() !== link.email.toLowerCase()) {
      return redirect303("/login?error=expired");
    }
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId: targetOwner.id } }),
      prisma.user.update({
        where: { id: targetOwner.id },
        data: {
          passwordHash: null,
          failedLogins: 0,
          lockedUntil: null,
          emailVerifiedAt: targetOwner.emailVerifiedAt ?? new Date(),
        },
      }),
    ]);
    await createSession(targetOwner.id);
    const resetTarget =
      nextPath ||
      (targetOwner.role === "AGENCY"
        ? "/agency/settings?password=reset_ready"
        : "/profile?password=reset_ready");
    return redirect303(resetTarget);
  }

  // Смена email разрешена СТРОГО по токену с purpose === "EMAIL_CHANGE" и targetUserId,
  // чтобы чужой pendingEmail не мог перехватить будущую обычную регистрацию жертвы.
  if (link.purpose === "EMAIL_CHANGE") {
    if (!link.targetUserId) {
      return redirect303("/profile?emailStatus=invalid#email-section");
    }
    const pendingOwner = await prisma.user.findUnique({
      where: { id: link.targetUserId },
      include,
    });
    if (!pendingOwner || pendingOwner.pendingEmail !== link.email) {
      return redirect303("/profile?emailStatus=invalid#email-section");
    }
    const taken = await prisma.user.findUnique({
      where: { email: link.email },
      select: { id: true },
    });
    if (taken && taken.id !== pendingOwner.id) {
      return redirect303("/profile?emailStatus=taken#email-section");
    }
    try {
      await prisma.$transaction([
        prisma.session.deleteMany({ where: { userId: pendingOwner.id } }),
        prisma.user.update({
          where: { id: pendingOwner.id },
          data: {
            email: link.email,
            pendingEmail: null,
            emailVerifiedAt: new Date(),
          },
        }),
      ]);
      user = await prisma.user.findUnique({
        where: { id: pendingOwner.id },
        include,
      });
    } catch {
      return redirect303("/profile?emailStatus=taken#email-section");
    }
  } else {
    // Обычный вход / регистрация: очищаем любые чужие pendingEmail на этот адрес
    await prisma.user.updateMany({
      where: { pendingEmail: link.email },
      data: { pendingEmail: null },
    });
    user = await prisma.user.findUnique({
      where: { email: link.email },
      include,
    });
  }

  const isNewUser = !user;
  let roleJustSet = isNewUser;
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: link.email,
        role: userRoleFor(link.role),
        // Ссылка дошла и была подтверждена — владение адресом доказано.
        emailVerifiedAt: new Date(),
      },
      include,
    });
  } else {
    const nextRole = resolveRoleChange(
      user.role,
      link.role,
      isBlankAccount({
        hasHrProfile: Boolean(user.hrProfile),
        hasWorkerProfile: Boolean(user.workerProfile),
        membershipCount: user._count.memberships,
        representationCount: user._count.representations,
      }),
    );
    if (nextRole) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { role: nextRole },
        include,
      });
      roleJustSet = true;
    }
  }

  // При первой верификации отзываем прежние неподтверждённые сессии.
  // Если вход идёт по независимой LOGIN-ссылке (а не по REGISTER_VERIFY от самой регистрации),
  // сбрасываем ВСЕ незаверенные каналы доступа (passwordHash, Telegram, MAX, pendingEmail, push, токены),
  // чтобы атакующий при pre-account takeover не сохранил постоянный доступ (C-1).
  if (!user.emailVerifiedAt) {
    const keepUnverifiedPassword =
      link.purpose === "REGISTER_VERIFY" && link.targetUserId === user.id;
    const targetId = user.id;
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId: targetId } }),
      ...(!keepUnverifiedPassword
        ? [
            prisma.messengerLinkToken.deleteMany({ where: { userId: targetId } }),
            prisma.pushSubscription.deleteMany({ where: { userId: targetId } }),
            // SEC-1: если агентство предсоздало учётку с чужим реальным email и сразу повесило ACTIVE,
            // при независимом входе настоящего владельца переводим такие связи в PENDING до его явного согласия 152-ФЗ.
            prisma.representation.updateMany({
              where: {
                workerId: targetId,
                status: "ACTIVE",
                ...(link.agencyId ? { agencyId: { not: link.agencyId } } : {}),
              },
              data: { status: "PENDING", activatedAt: null },
            }),
          ]
        : []),
      prisma.user.update({
        where: { id: targetId },
        data: {
          emailVerifiedAt: new Date(),
          ...(keepUnverifiedPassword
            ? {}
            : {
                passwordHash: null,
                failedLogins: 0,
                lockedUntil: null,
                telegramId: null,
                telegramUsername: null,
                maxUserId: null,
                maxUsername: null,
                pendingEmail: null,
              }),
        },
      }),
    ]);
    user = (await prisma.user.findUnique({ where: { id: targetId }, include }))!;
  } else if (user.failedLogins > 0 || user.lockedUntil) {
    // UX-3: вход по магической ссылке снимает временную блокировку пароля
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
  }

  // 152-ФЗ: автоматически активируем только приглашение того агентства, по ссылке которого
  // пришёл пользователь (`link.agencyId`). Остальные приглашения переводятся в PENDING.
  await acceptPendingInvites(user.id, user.email, link.agencyId);

  if (targetOrgId) {
    const membership = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: targetOrgId } },
      include: { org: { select: { id: true, type: true } } },
    });
    if (membership) {
      const nextRole = membership.org.type === "AGENCY" ? "AGENCY" : "HR";
      if (user.role !== nextRole) {
        await prisma.user.update({ where: { id: user.id }, data: { role: nextRole } });
      }
      await createSession(user.id, membership.org.id);
      return redirect303(nextRole === "AGENCY" ? "/agency/shifts" : "/hr");
    }
  }

  if (nextPath) {
    const joinMatch = nextPath.match(/^\/join\/([A-Za-z0-9_-]+)$/);
    if (joinMatch) {
      const res = await redeemOrgInvite({ userId: user.id, token: joinMatch[1] });
      if (res.ok && res.orgId) {
        const nextRole = res.orgType === "AGENCY" ? "AGENCY" : "HR";
        if (user.role !== nextRole) {
          await prisma.user.update({ where: { id: user.id }, data: { role: nextRole } });
        }
        await createSession(user.id, res.orgId);
        return redirect303(nextRole === "AGENCY" ? "/agency/shifts" : "/hr");
      }
    }
    await createSession(user.id);
    return redirect303(nextPath);
  }

  await createSession(user.id);

  const target = resolveSignupTarget(
    { role: link.role, agencyId: link.agencyId },
    roleJustSet,
  );
  if (target !== "/") {
    return redirect303(target);
  }

  if (user.role === "HR" && !user.hrProfile) {
    const hasHotelMembership = await prisma.membership.findFirst({
      where: { userId: user.id, org: { type: "CLIENT" } },
      select: { orgId: true },
    });
    if (!hasHotelMembership) {
      return redirect303("/onboarding/hr");
    }
  }
  if (user.role === "WORKER" && !user.workerProfile) {
    return redirect303("/onboarding/worker");
  }
  if (user.role === "AGENCY") {
    return redirect303("/agency");
  }

  const dest = user.role === "HR" ? "/hr" : "/feed";
  return redirect303(dest);
}
