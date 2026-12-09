import { cookies } from "next/headers";
import { prisma } from "./db";
import { generateToken } from "./auth-token";

const SESSION_COOKIE = "horeca_session";
const SESSION_TTL_DAYS = 30;

export { generateToken, createMagicLink, consumeMagicLink } from "./auth-token";

export async function createSession(
  userId: string,
  activeOrgId?: string | null,
  opts?: { crossSite?: boolean },
) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000);

  let resolvedOrgId = activeOrgId ?? null;
  if (!resolvedOrgId) {
    // UX-5: подбираем активную организацию строго в соответствии с текущей user.role
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (user?.role === "WORKER") {
      resolvedOrgId = null;
    } else if (user?.role === "AGENCY" || user?.role === "HR") {
      const targetType = user.role === "AGENCY" ? "AGENCY" : "CLIENT";
      const matchingMembership = await prisma.membership.findFirst({
        where: { userId, org: { type: targetType } },
        orderBy: { createdAt: "asc" },
        select: { orgId: true },
      });
      resolvedOrgId = matchingMembership?.orgId ?? null;
    } else {
      const firstMembership = await prisma.membership.findFirst({
        where: { userId },
        orderBy: { createdAt: "asc" },
        select: { orgId: true },
      });
      resolvedOrgId = firstMembership?.orgId ?? null;
    }
  }

  await prisma.session.create({
    data: { userId, token, activeOrgId: resolvedOrgId, expiresAt },
  });
  const isProd = process.env.NODE_ENV === "production";
  cookies().set(SESSION_COOKIE, token, {
    httpOnly: true,
    // В проде всегда SameSite=None; Secure (HTTPS), чтобы вход из WebView / iframe (Telegram/MAX)
    // работал единообразно и при авто-входе, и при ручном входе. Защиту от CSRF обеспечивает lib/csrf.ts.
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const token = cookies().get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { token } });
  const isProd = process.env.NODE_ENV === "production";
  cookies().set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentSession() {
  let token: string | undefined;
  try {
    token = cookies().get(SESSION_COOKIE)?.value;
  } catch {
    return null;
  }
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { token },
    include: {
      user: {
        include: { hrProfile: true, workerProfile: true },
      },
    },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session;
}

export async function getActiveOrgId(): Promise<string | null> {
  const session = await getCurrentSession();
  return session?.activeOrgId ?? null;
}

export async function getCurrentUser() {
  const session = await getCurrentSession();
  return session?.user ?? null;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHORIZED");
  return user;
}

/**
 * Переключает текущую сессию пользователя на другую организацию (или в личный
 * кабинет исполнителя при `targetOrgId === null`).
 *
 * Проверяет наличие активного `Membership`, обновляет `Session.activeOrgId` и
 * синхронизирует `User.role` для полной совместимости со всеми маршрутами.
 */
export async function switchActiveWorkspace(targetOrgId: string | null): Promise<{
  ok: boolean;
  redirectTo?: string;
  error?: string;
}> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "UNAUTHORIZED" };

  if (targetOrgId === null) {
    await prisma.$transaction([
      prisma.session.update({
        where: { id: session.id },
        data: { activeOrgId: null },
      }),
      prisma.user.update({
        where: { id: session.userId },
        data: { role: "WORKER" },
      }),
    ]);
    return { ok: true, redirectTo: "/feed" };
  }

  const membership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: session.userId, orgId: targetOrgId } },
    include: { org: { select: { id: true, type: true } } },
  });
  if (!membership) {
    return { ok: false, error: "NOT_A_MEMBER" };
  }

  const nextRole = membership.org.type === "AGENCY" ? "AGENCY" : "HR";
  await prisma.$transaction([
    prisma.session.update({
      where: { id: session.id },
      data: { activeOrgId: membership.org.id },
    }),
    prisma.user.update({
      where: { id: session.userId },
      data: { role: nextRole },
    }),
  ]);

  return {
    ok: true,
    redirectTo: nextRole === "AGENCY" ? "/agency/shifts" : "/hr",
  };
}
