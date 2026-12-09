"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getHotelContext,
  PERMISSIONS,
  ROLE_PRESETS,
  serializePermissions,
  type Permission,
} from "@/lib/domain/permissions";
import { createOrgInvite, rotateOrgJoinCode } from "@/lib/domain/workspace";
import { geocodeAddress } from "@/lib/domain/geo";
import { cityKeyOf } from "@/lib/domain/city";
import { createNotification } from "@/lib/domain/notifications";
import { createMagicLink } from "@/lib/auth-token";
import { sendEmail } from "@/lib/email";
import { renderBrandedEmail } from "@/lib/email-template";
import { isAdmin } from "@/lib/domain/access";
import { requirePlatformAdmin } from "@/lib/guards";
import { isSyntheticEmail } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";
import { appUrl } from "@/lib/app-url";
import { notify } from "@/lib/domain/notify";

async function requireTeamAccess() {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TEAM")) redirect("/hr");
  return { user, ctx };
}

function readPermissionsFromForm(formData: FormData): Permission[] {
  const presetKey = String(formData.get("preset") ?? "");
  if (presetKey && ROLE_PRESETS[presetKey]) {
    return ROLE_PRESETS[presetKey].permissions;
  }
  const selected: Permission[] = [];
  for (const p of PERMISSIONS) {
    if (formData.get(`perm_${p}`)) selected.push(p);
  }
  return selected;
}

export async function addTeamMember(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const rl = checkRateLimit({
    key: `team-add:${ctx.org.id}`,
    windowMs: 10 * 60_000,
    max: 20,
  });
  if (!rl.allowed) redirect("/hr/settings?tab=team");

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim() || null;
  const department = String(formData.get("department") ?? "").trim() || null;
  const presetKey = String(formData.get("preset") ?? "SUPERVISOR");
  if (!email || !email.includes("@") || isSyntheticEmail(email)) return;
  if (isAdmin(email) && !(isAdmin(user.email) && Boolean(user.emailVerifiedAt))) return;

  const preset = ROLE_PRESETS[presetKey] ?? ROLE_PRESETS.SUPERVISOR;
  const requestedRole = preset.role;
  const canGrantAdmin = ctx.membership.role === "OWNER" || ctx.membership.role === "ADMIN";
  const role =
    requestedRole === "OWNER"
      ? "ADMIN"
      : requestedRole === "ADMIN" && !canGrantAdmin
        ? "MANAGER"
        : requestedRole;
  const rawPerms = readPermissionsFromForm(formData);
  const perms = canGrantAdmin
    ? rawPerms
    : rawPerms.filter((p) => ctx.can(p));

  let target = await prisma.user.findUnique({ where: { email } });
  const isNewUser = !target;
  if (!target) {
    target = await prisma.user.create({
      data: {
        email,
        name,
        role: "HR",
        emailVerifiedAt: null,
      },
    });
  } else {
    const existingMember = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: target.id, orgId: ctx.org.id } },
      select: { role: true },
    });
    // Защита от понижения OWNER и от изменения ADMIN не-владельцем через addTeamMember
    if (existingMember?.role === "OWNER") return;
    if (existingMember?.role === "ADMIN" && ctx.membership.role !== "OWNER") return;
    if (target.id === user.id && !canGrantAdmin) return;
    if (name && !target.name) {
      await prisma.user.update({ where: { id: target.id }, data: { name } });
    }
  }

  await prisma.$transaction([
    prisma.membership.upsert({
      where: { userId_orgId: { userId: target.id, orgId: ctx.org.id } },
      update: {
        role,
        permissions: serializePermissions(perms),
        department,
      },
      create: {
        userId: target.id,
        orgId: ctx.org.id,
        role,
        permissions: serializePermissions(perms),
        department,
      },
    }),
    // Закрываем устаревшие OrgJoinRequest, чтобы они не могли позже перезаписать роль (H-3)
    prisma.orgJoinRequest.updateMany({
      where: { orgId: ctx.org.id, userId: target.id, status: "PENDING" },
      data: { status: "APPROVED", reviewedById: user.id, reviewedAt: new Date() },
    }),
  ]);

  // Создаём magic-link (действует 7 дней), чтобы приглашённый мог войти в 1 клик прямо из письма
  const { token } = await prisma.magicLink
    .create({
      data: {
        email,
        token: (await import("@/lib/auth-token")).generateToken(),
        role: "CLIENT",
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      },
    });
  const loginUrl = appUrl(
    `/auth/verify?token=${token}&orgId=${encodeURIComponent(ctx.org.id)}`,
  ).toString();
  const inviterName = user.name?.trim() || user.email;

  const { html, text } = renderBrandedEmail({
    badge: "Приглашение в команду",
    heading: `Вас пригласили в команду «${ctx.org.name}»`,
    paragraphs: [
      `${inviterName} добавил вас в кабинет отеля «${ctx.org.name}» на платформе Horeca.tech.`,
      `Ваша роль: ${preset.label}${department ? ` · Подразделение: ${department}` : ""}.`,
      isNewUser
        ? "Нажмите кнопку ниже, чтобы сразу войти в кабинет (ссылка действует 7 дней). Пароль можно задать позже в разделе «Профиль»."
        : "Нажмите кнопку ниже, чтобы открыть кабинет отеля, или переключите организацию в шапке сайта.",
    ],
    ctaLabel: `Открыть «${ctx.org.name}»`,
    ctaUrl: loginUrl,
    footnote: "Если вы не ожидали это приглашение — просто проигнорируйте письмо.",
  });

  await sendEmail(
    email,
    `Приглашение в команду «${ctx.org.name}» — Horeca.tech`,
    html,
    text,
    "team_invite",
  ).catch(() => {});

  // Также шлём уведомление в кабинет + Telegram/MAX (если аккаунт уже есть и привязан)
  await notify(target.id, {
    kind: "JOIN_APPROVED",
    title: `Вас добавили в «${ctx.org.name}»`,
    body: `${inviterName} назначил вам роль «${preset.label}»${department ? ` (${department})` : ""}. Откройте кабинет отеля.`,
    url: "/hr",
    buttonText: "Открыть кабинет",
    skipEmail: true,
  }).catch(() => {});

  revalidatePath("/hr/settings");
  redirect(`/hr/settings?tab=team&invited=${encodeURIComponent(email)}#setup-guide`);
}

export async function transferOwnershipAction(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  if (ctx.membership.role !== "OWNER") {
    redirect("/hr/settings?tab=team&error=owner_only");
  }
  const targetUserId = String(formData.get("targetUserId") ?? "").trim();
  if (!targetUserId || targetUserId === user.id) return;

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId: ctx.org.id } },
    include: { user: { select: { name: true, email: true } } },
  });
  if (!targetMembership) return;

  const allPerms = serializePermissions(PERMISSIONS);
  await prisma.$transaction([
    prisma.membership.update({
      where: { userId_orgId: { userId: targetUserId, orgId: ctx.org.id } },
      data: { role: "OWNER", permissions: allPerms },
    }),
    prisma.membership.update({
      where: { userId_orgId: { userId: user.id, orgId: ctx.org.id } },
      data: { role: "ADMIN", permissions: allPerms },
    }),
  ]);

  const prevOwnerName = user.name?.trim() || user.email;
  await notify(targetUserId, {
    kind: "JOIN_APPROVED",
    title: `Вы стали владельцем «${ctx.org.name}»`,
    body: `${prevOwnerName} передал вам права владельца организации «${ctx.org.name}» и перешёл в роль Администратора.`,
    url: "/hr/settings",
    buttonText: "Открыть настройки",
  }).catch(() => {});

  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=team&transferred=1");
}

export async function updateMemberPermissions(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const targetUserId = String(formData.get("userId") ?? "");
  const department = String(formData.get("department") ?? "").trim() || null;
  const role = String(formData.get("role") ?? "MANAGER");
  if (!targetUserId) return;

  const perms: Permission[] = [];
  for (const p of PERMISSIONS) {
    if (formData.get(`perm_${p}`)) perms.push(p);
  }

  const existingTarget = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId: ctx.org.id } },
  });
  if (!existingTarget) return;
  // OWNER не может быть понижен через обычное редактирование (только через передачу владения)
  if (existingTarget.role === "OWNER") return;
  // Запрещаем самоэскалацию и изменение роли ADMIN кем-либо, кроме OWNER
  if (targetUserId === user.id && ctx.membership.role !== "OWNER") return;
  if (existingTarget.role === "ADMIN" && ctx.membership.role !== "OWNER") return;

  const isOwnerOrAdmin = ctx.membership.role === "OWNER" || ctx.membership.role === "ADMIN";
  const nextRole =
    role === "ADMIN" && isOwnerOrAdmin
      ? "ADMIN"
      : role === "SUPERVISOR"
        ? "SUPERVISOR"
        : "MANAGER";
  // Если понижаем ADMIN → MANAGER/SUPERVISOR, отключённые чекбоксы не приходят в FormData:
  // вместо обнуления прав выдаём базовый пресет выбранной роли.
  const rawEffectivePerms =
    existingTarget.role === "ADMIN" && nextRole !== "ADMIN" && perms.length === 0
      ? nextRole === "SUPERVISOR"
        ? ROLE_PRESETS.SUPERVISOR.permissions
        : ROLE_PRESETS.HR.permissions
      : perms;
  const effectivePerms = isOwnerOrAdmin
    ? rawEffectivePerms
    : rawEffectivePerms.filter((p) => ctx.can(p));
  const nextPerms =
    nextRole === "ADMIN" ? serializePermissions(PERMISSIONS) : serializePermissions(effectivePerms);

  await prisma.membership.updateMany({
    where: { userId: targetUserId, orgId: ctx.org.id },
    data: {
      role: nextRole,
      permissions: nextPerms,
      department,
    },
  });

  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=team&saved=permissions#setup-guide");
}

export async function removeTeamMember(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const targetUserId = String(formData.get("userId") ?? "");
  if (!targetUserId || targetUserId === user.id) return;

  const existingTarget = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId: ctx.org.id } },
  });
  if (!existingTarget) return;
  // Владельца (OWNER) нельзя удалить никому; администратора может удалить только OWNER
  if (existingTarget.role === "OWNER") return;
  if (existingTarget.role === "ADMIN" && ctx.membership.role !== "OWNER") return;

  await prisma.$transaction([
    prisma.membership.deleteMany({
      where: { userId: targetUserId, orgId: ctx.org.id },
    }),
    prisma.session.updateMany({
      where: { userId: targetUserId, activeOrgId: ctx.org.id },
      data: { activeOrgId: null },
    }),
  ]);
  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=team");
}

export async function createDepartment(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const name = String(formData.get("name") ?? "").trim();
  const code = String(formData.get("code") ?? "").trim() || null;
  if (!name) return;

  await prisma.department.upsert({
    where: { orgId_name: { orgId: ctx.org.id, name } },
    update: { code },
    create: { orgId: ctx.org.id, name, code },
  });
  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=catalogs&saved=department");
}

export async function deleteDepartment(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await prisma.department.deleteMany({ where: { id, orgId: ctx.org.id } });
  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=catalogs&saved=department");
}

export async function createPositionAction(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  if (ctx.membership.role !== "OWNER" && ctx.membership.role !== "ADMIN") {
    redirect("/hr/settings?tab=catalogs");
  }
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  if (name.length < 2) redirect("/hr/settings?tab=catalogs");

  const existing = await prisma.position.findMany();
  const duplicate = existing.find(
    (p) => p.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) {
    redirect(`/hr/settings?tab=catalogs&error=pos_exists#positions`);
  }

  await prisma.position.create({ data: { name } });
  revalidatePath("/hr/settings");
  revalidatePath("/hr/shifts/new");
  redirect(`/hr/settings?tab=catalogs&saved=position#positions`);
}

export async function upsertPositionGrade(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const positionId = Number(formData.get("positionId"));
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  const serviceName = String(formData.get("serviceName") ?? "").trim().slice(0, 120) || null;
  const rawRate = Number(formData.get("baseHourlyRate") ?? 500);
  const baseHourlyRate = Number.isFinite(rawRate) ? Math.min(50_000, Math.max(100, Math.round(rawRate))) : 500;
  const rawMult = Number(String(formData.get("urgentMultiplier") ?? "2.5").replace(",", "."));
  const urgentMultiplier = Number.isFinite(rawMult) ? Math.min(5, Math.max(1, rawMult)) : 2.5;
  if (!Number.isInteger(positionId) || positionId <= 0 || !name) return;

  await prisma.positionGrade.upsert({
    where: { orgId_positionId_name: { orgId: ctx.org.id, positionId, name } },
    update: { serviceName, baseHourlyRate, urgentMultiplier },
    create: {
      orgId: ctx.org.id,
      positionId,
      name,
      serviceName,
      baseHourlyRate,
      urgentMultiplier,
    },
  });
  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=catalogs&saved=department");
}

export async function deletePositionGrade(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await prisma.positionGrade.deleteMany({ where: { id, orgId: ctx.org.id } });
  revalidatePath("/hr/settings");
  redirect("/hr/settings?tab=catalogs&saved=department");
}

/**
 * SEC-2: Привязка аккредитованных агентств и настройка комиссии/НДС — только администратор платформы.
 * Управление перенесено в `/admin/orgs` (adminLinkAgencyToHotel / adminToggleAgencyLink).
 */
export async function linkAgencyToHotel(formData: FormData) {
  await requirePlatformAdmin();
  const clientOrgId = String(formData.get("clientOrgId") ?? "").trim();
  const agencyOrgId = String(formData.get("agencyOrgId") ?? "").trim();
  if (!clientOrgId || !agencyOrgId || clientOrgId === agencyOrgId) return;
  const contractNumber = String(formData.get("contractNumber") ?? "").trim() || null;
  const contractDate = String(formData.get("contractDate") ?? "").trim() || null;
  const rawComm = Number(String(formData.get("commissionPct") ?? "3").replace(",", "."));
  const commissionPct = Number.isFinite(rawComm) ? Math.max(0, Math.min(30, rawComm)) : 3;
  const rawVat = Number(formData.get("vatRate") ?? 22);
  const vatRate = [0, 5, 7, 10, 20, 22].includes(rawVat) ? rawVat : 22;
  const rawPayDays = Number(formData.get("paymentDays") ?? 14);
  const paymentDays = Number.isFinite(rawPayDays) ? Math.min(90, Math.max(1, Math.round(rawPayDays))) : 14;
  const rawPriority = Number(formData.get("priority") ?? 1);
  const priority = Number.isFinite(rawPriority) ? Math.min(100, Math.max(1, Math.round(rawPriority))) : 1;

  await prisma.hotelAgencyLink.upsert({
    where: { clientOrgId_agencyOrgId: { clientOrgId, agencyOrgId } },
    update: {
      contractNumber,
      contractDate,
      commissionPct,
      vatRate,
      paymentDays,
      priority,
      active: true,
    },
    create: {
      clientOrgId,
      agencyOrgId,
      contractNumber,
      contractDate,
      commissionPct,
      vatRate,
      paymentDays,
      priority,
      active: true,
    },
  });
  revalidatePath("/admin/orgs");
  revalidatePath("/hr/settings");
}

export async function toggleAgencyLink(formData: FormData) {
  await requirePlatformAdmin();
  const id = String(formData.get("id") ?? "");
  const active = String(formData.get("active")) === "true";
  if (!id) return;

  await prisma.hotelAgencyLink.updateMany({
    where: { id },
    data: { active },
  });
  revalidatePath("/admin/orgs");
  revalidatePath("/hr/settings");
}

export async function updateOrgRequisites(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const name = String(formData.get("name") ?? "").trim();
  const legalName = String(formData.get("legalName") ?? "").trim();
  const inn = String(formData.get("inn") ?? "").replace(/\D/g, "").trim();
  const kpp = String(formData.get("kpp") ?? "").replace(/\D/g, "").trim() || null;
  const edoId = String(formData.get("edoId") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim();

  if (
    name.length < 2 ||
    legalName.length < 2 ||
    (inn.length !== 10 && inn.length !== 12) ||
    address.length < 5
  ) {
    redirect("/hr/settings?tab=requisites&error=requisites#requisites");
  }

  let lat: number | undefined;
  let lng: number | undefined;
  let city: string | undefined;
  if (address && (address !== ctx.org.address || ctx.org.lat === null || ctx.org.lng === null)) {
    const geo = await geocodeAddress(address, ctx.org.city);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
      if (geo.city) city = geo.city;
    }
  }

  await prisma.org.update({
    where: { id: ctx.org.id },
    data: {
      name,
      legalName,
      inn,
      kpp,
      edoId,
      address,
      ...(lat !== undefined ? { lat } : {}),
      ...(lng !== undefined ? { lng } : {}),
      ...(city ? { city, cityKey: cityKeyOf(city) } : {}),
    },
  });
  revalidatePath("/hr/settings");
  revalidatePath("/hr/analytics");
  revalidatePath("/hr");
  redirect("/hr/settings?tab=requisites&saved=requisites#setup-guide");
}

export async function regenerateJoinCodeAction() {
  const { ctx } = await requireTeamAccess();
  await rotateOrgJoinCode(ctx.org.id);
  revalidatePath("/hr/settings");
}

export async function createOrgInviteAction(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const presetKey = String(formData.get("preset") ?? "SUPERVISOR");
  const department = String(formData.get("department") ?? "").trim() || null;
  const maxUsesRaw = Number(formData.get("maxUses") ?? 1);
  const maxUses = Number.isFinite(maxUsesRaw) ? Math.min(100, Math.max(1, Math.round(maxUsesRaw))) : 1;
  const preset = ROLE_PRESETS[presetKey] ?? ROLE_PRESETS.SUPERVISOR;
  const isOwnerOrAdmin = ctx.membership.role === "OWNER" || ctx.membership.role === "ADMIN";
  const canGrantPreset =
    preset.role === "OWNER"
      ? ctx.membership.role === "OWNER"
      : preset.role === "ADMIN"
        ? isOwnerOrAdmin
        : true;
  const inviteRole = canGrantPreset ? preset.role : "MANAGER";
  const baseInvitePerms = canGrantPreset ? preset.permissions : ROLE_PRESETS.HR.permissions;
  const invitePerms = isOwnerOrAdmin
    ? baseInvitePerms
    : baseInvitePerms.filter((p) => ctx.can(p));

  await createOrgInvite({
    orgId: ctx.org.id,
    createdById: user.id,
    role: inviteRole,
    permissions: invitePerms,
    department,
    maxUses,
    ttlHours: 72,
  });
  revalidatePath("/hr/settings");
}

export async function revokeOrgInviteAction(formData: FormData) {
  const { ctx } = await requireTeamAccess();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  await prisma.orgInvite.deleteMany({ where: { id, orgId: ctx.org.id } });
  revalidatePath("/hr/settings");
}

export async function approveJoinRequestAction(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const requestId = String(formData.get("requestId") ?? "");
  const presetKey = String(formData.get("preset") ?? "SUPERVISOR");
  if (!requestId) return;

  const req = await prisma.orgJoinRequest.findFirst({
    where: { id: requestId, orgId: ctx.org.id, status: "PENDING" },
  });
  if (!req) return;

  const preset = ROLE_PRESETS[presetKey] ?? ROLE_PRESETS.SUPERVISOR;
  const isOwnerOrAdmin = ctx.membership.role === "OWNER" || ctx.membership.role === "ADMIN";
  const canGrantPreset =
    preset.role === "OWNER"
      ? ctx.membership.role === "OWNER"
      : preset.role === "ADMIN"
        ? isOwnerOrAdmin
        : true;
  const assignedRole = canGrantPreset ? preset.role : "MANAGER";
  const baseAssignedPerms = canGrantPreset ? preset.permissions : ROLE_PRESETS.HR.permissions;
  const assignedPerms = isOwnerOrAdmin
    ? baseAssignedPerms
    : baseAssignedPerms.filter((p) => ctx.can(p));
  const [targetUser, existingMembership] = await Promise.all([
    prisma.user.findUnique({
      where: { id: req.userId },
      select: { role: true, workerProfile: { select: { userId: true } } },
    }),
    prisma.membership.findUnique({
      where: { userId_orgId: { userId: req.userId, orgId: ctx.org.id } },
      select: { role: true },
    }),
  ]);

  // H-3: если пользователь уже состоит в организации (например, стал OWNER/ADMIN),
  // только закрываем устаревшую заявку, не перезаписывая его роль и права.
  await prisma.$transaction([
    ...(!existingMembership
      ? [
          prisma.membership.create({
            data: {
              userId: req.userId,
              orgId: ctx.org.id,
              role: assignedRole,
              permissions: serializePermissions(assignedPerms),
              department: req.note,
            },
          }),
        ]
      : []),
    prisma.orgJoinRequest.update({
      where: { id: req.id },
      data: {
        status: "APPROVED",
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    }),
    // Если пользователь регистрировался по коду отеля (ещё без workerProfile) —
    // сразу переводим его роль в HR, чтобы при входе и клике по уведомлению он попадал в отель.
    ...(targetUser && targetUser.role === "WORKER" && !targetUser.workerProfile
      ? [
          prisma.user.update({
            where: { id: req.userId },
            data: { role: "HR" },
          }),
          prisma.session.updateMany({
            where: { userId: req.userId },
            data: { activeOrgId: ctx.org.id },
          }),
        ]
      : []),
  ]);

  await createNotification({
    userId: req.userId,
    kind: "JOIN_APPROVED",
    title: `Доступ в «${ctx.org.name}» подтверждён`,
    body: `Вас добавили в команду (${preset.label}). Переключите организацию в шапке сайта.`,
    url: "/hr",
  }).catch(() => {});

  revalidatePath("/hr/settings");
}

export async function rejectJoinRequestAction(formData: FormData) {
  const { user, ctx } = await requireTeamAccess();
  const requestId = String(formData.get("requestId") ?? "");
  if (!requestId) return;

  await prisma.orgJoinRequest.updateMany({
    where: { id: requestId, orgId: ctx.org.id, status: "PENDING" },
    data: {
      status: "REJECTED",
      reviewedById: user.id,
      reviewedAt: new Date(),
    },
  });
  revalidatePath("/hr/settings");
}
