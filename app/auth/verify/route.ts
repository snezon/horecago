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
import { safeRelativePath } from "@/lib/safe-redirect";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const nextPath = safeRelativePath(req.nextUrl.searchParams.get("next"));
  const targetOrgId = req.nextUrl.searchParams.get("orgId")?.trim() || null;
  if (!token) return NextResponse.redirect(appUrl("/login"));

  const { link, reason } = await consumeMagicLink(token);
  if (!link) {
    const error = reason === "used" ? "used" : "expired";
    return NextResponse.redirect(appUrl(`/login?error=${error}`));
  }

  const include = {
    hrProfile: true,
    workerProfile: true,
    _count: { select: { memberships: true, representations: true } },
  } as const;

  let user = await prisma.user.findUnique({
    where: { email: link.email },
    include,
  });

  const isNewUser = !user;
  let roleJustSet = isNewUser;
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: link.email,
        role: userRoleFor(link.role),
        // Ссылка дошла и была открыта — владение адресом доказано.
        emailVerifiedAt: new Date(),
      },
      include,
    });
  } else {
    // Роль раньше бралась из ссылки только при создании пользователя, и
    // человек, заведённый когда-то пустой ссылкой, навсегда оставался
    // работником: зарегистрировавшись отелем, он попадал в кабинет соискателя.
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

  // Переход по ссылке — и есть подтверждение почты, в том числе для того,
  // кто зарегистрировался паролем и письма ещё не открывал.
  // При первой верификации отзываем прежние неподтверждённые сессии (защита от pre-account takeover).
  if (!user.emailVerifiedAt) {
    await prisma.session.deleteMany({ where: { userId: user.id } });
    user = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
      include,
    });
  }

  // 152-ФЗ: автоматически активируем только приглашение того агентства, по ссылке которого
  // пришёл пользователь (`link.agencyId`). Остальные приглашения переводятся в PENDING
  // для явного подтверждения согласия в /profile.
  await acceptPendingInvites(user.id, user.email, link.agencyId);

  // Если переход был из письма-приглашения в конкретную организацию — сразу активируем
  // её в сессии и выставляем роль HR/AGENCY (даже если раньше аккаунт был WORKER).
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
      return NextResponse.redirect(
        appUrl(nextRole === "AGENCY" ? "/agency/shifts" : "/hr"),
      );
    }
  }

  // Если ссылка входа несла целевой путь (например, /join/<token> из инвайт-ссылки),
  // автоматически принимаем инвайт и переводим прямо в кабинет организации.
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
        return NextResponse.redirect(
          appUrl(nextRole === "AGENCY" ? "/agency/shifts" : "/hr"),
        );
      }
    }
    await createSession(user.id);
    return NextResponse.redirect(appUrl(nextPath));
  }

  await createSession(user.id);

  const target = resolveSignupTarget(
    { role: link.role, agencyId: link.agencyId },
    roleJustSet,
  );
  if (target !== "/") {
    return NextResponse.redirect(appUrl(target));
  }

  // Вернувшийся пользователь: если HR уже состоит в команде отеля по инвайту,
  // не заставляем его заполнять онбординг создания нового отеля.
  if (user.role === "HR" && !user.hrProfile) {
    const hasHotelMembership = await prisma.membership.findFirst({
      where: { userId: user.id, org: { type: "CLIENT" } },
      select: { orgId: true },
    });
    if (!hasHotelMembership) {
      return NextResponse.redirect(appUrl("/onboarding/hr"));
    }
  }
  if (user.role === "WORKER" && !user.workerProfile) {
    return NextResponse.redirect(appUrl("/onboarding/worker"));
  }
  if (user.role === "AGENCY") {
    return NextResponse.redirect(appUrl("/agency"));
  }

  const dest = user.role === "HR" ? "/hr" : "/feed";
  return NextResponse.redirect(appUrl(dest));
}
