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
import { appUrl } from "@/lib/app-url";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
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
  if (!user.emailVerifiedAt) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
      include,
    });
  }

  await createSession(user.id);

  // Приглашение — самостоятельная запись в базе, а не состояние ссылки:
  // принимаем все ожидающие приглашения на этот адрес при любом входе, а не
  // только когда человек перешёл именно по ссылке приглашения.
  await acceptPendingInvites(user.id, user.email);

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
