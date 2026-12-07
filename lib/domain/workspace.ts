import crypto from "crypto";
import { prisma } from "@/lib/db";
import { parsePermissions, serializePermissions, type Permission } from "@/lib/domain/permissions";
import { notify } from "@/lib/domain/notify";

const TRANSLIT: Record<string, string> = {
  а: "A", б: "B", в: "V", г: "G", д: "D", е: "E", ё: "E", ж: "ZH", з: "Z",
  и: "I", й: "Y", к: "K", л: "L", м: "M", н: "N", о: "O", п: "P", р: "R",
  с: "S", т: "T", у: "U", ф: "F", х: "H", ц: "TS", ч: "CH", ш: "SH", щ: "SH",
  ъ: "", ы: "Y", ь: "", э: "E", ю: "YU", я: "YA",
};

/**
 * Генерирует короткий, удобный для диктовки по телефону код организации,
 * например: `COSMOS-4829` или `STAFF-3194`.
 */
export function generateJoinCode(orgName: string): string {
  const cleaned = orgName
    .toLowerCase()
    .split("")
    .map((ch) => TRANSLIT[ch] ?? (/[a-z0-9]/.test(ch) ? ch.toUpperCase() : ""))
    .join("")
    .replace(/[^A-Z0-9]/g, "");

  const prefix = (cleaned.slice(0, 6) || "ORG").padEnd(3, "X");
  const suffix = String(crypto.randomInt(1000, 9999));
  return `${prefix}-${suffix}`;
}

export function normalizeJoinCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9-]/g, "");
}

/**
 * Гарантирует, что у организации есть уникальный `joinCode`, и возвращает его.
 */
export async function ensureOrgJoinCode(orgId: string): Promise<string> {
  const org = await prisma.org.findUnique({
    where: { id: orgId },
    select: { id: true, name: true, joinCode: true },
  });
  if (!org) throw new Error("ORG_NOT_FOUND");
  if (org.joinCode) return org.joinCode;

  for (let i = 0; i < 6; i++) {
    const candidate = generateJoinCode(org.name);
    const conflict = await prisma.org.findUnique({
      where: { joinCode: candidate },
      select: { id: true },
    });
    if (!conflict) {
      await prisma.org.update({
        where: { id: org.id },
        data: { joinCode: candidate },
      });
      return candidate;
    }
  }

  const fallback = `ORG-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  await prisma.org.update({
    where: { id: org.id },
    data: { joinCode: fallback },
  });
  return fallback;
}

export async function rotateOrgJoinCode(orgId: string): Promise<string> {
  const org = await prisma.org.findUnique({
    where: { id: orgId },
    select: { id: true, name: true },
  });
  if (!org) throw new Error("ORG_NOT_FOUND");

  for (let i = 0; i < 6; i++) {
    const candidate = generateJoinCode(org.name);
    const conflict = await prisma.org.findUnique({
      where: { joinCode: candidate },
      select: { id: true },
    });
    if (!conflict) {
      await prisma.org.update({
        where: { id: org.id },
        data: { joinCode: candidate },
      });
      return candidate;
    }
  }
  const fallback = `ORG-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  await prisma.org.update({
    where: { id: org.id },
    data: { joinCode: fallback },
  });
  return fallback;
}

export interface WorkspaceOption {
  orgId: string | null; // null = личный кабинет исполнителя (WORKER)
  name: string;
  orgType: "CLIENT" | "AGENCY" | "PERSONAL";
  roleLabel: string;
  department: string | null;
  active: boolean;
}

export interface PendingJoinSummary {
  id: string;
  orgName: string;
  orgType: string;
  status: string;
}

const ROLE_LABELS_RU: Record<string, string> = {
  OWNER: "Владелец",
  ADMIN: "Администратор",
  MANAGER: "Менеджер / HR",
  SUPERVISOR: "Супервайзер",
};

/**
 * Список всех доступных пользователю организаций (отелей и агентств) +
 * опция личного кабинета исполнителя (только если у пользователя есть профиль исполнителя).
 */
export async function getUserWorkspaces(
  userId: string,
  userRole: string,
  activeOrgId: string | null,
): Promise<{
  workspaces: WorkspaceOption[];
  pendingRequests: PendingJoinSummary[];
}> {
  const [memberships, joinRequests, workerProfile] = await Promise.all([
    prisma.membership.findMany({
      where: { userId },
      include: { org: { select: { id: true, name: true, type: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.orgJoinRequest.findMany({
      where: { userId, status: "PENDING" },
      include: { org: { select: { name: true, type: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.workerProfile.findUnique({
      where: { userId },
      select: { userId: true },
    }),
  ]);

  const effectiveActiveOrgId =
    userRole === "WORKER"
      ? null
      : activeOrgId && memberships.some((m) => m.orgId === activeOrgId)
        ? activeOrgId
        : memberships.find((m) =>
            userRole === "AGENCY" ? m.org.type === "AGENCY" : m.org.type === "CLIENT",
          )?.orgId ?? memberships[0]?.orgId ?? null;

  const workspaces: WorkspaceOption[] = memberships.map((m) => ({
    orgId: m.org.id,
    name: m.org.name,
    orgType: m.org.type === "AGENCY" ? "AGENCY" : "CLIENT",
    roleLabel: ROLE_LABELS_RU[m.role] ?? m.role,
    department: m.department,
    active: effectiveActiveOrgId === m.org.id,
  }));

  // Личный кабинет исполнителя показываем только тем, у кого реально есть профиль исполнителя
  // или кто сейчас работает в роли WORKER (отелям и агентствам лишний пункт не нужен).
  if (workerProfile || userRole === "WORKER" || memberships.length === 0) {
    workspaces.push({
      orgId: null,
      name: "Личный кабинет",
      orgType: "PERSONAL",
      roleLabel: "Исполнитель",
      department: null,
      active: userRole === "WORKER" || effectiveActiveOrgId === null,
    });
  }

  return {
    workspaces,
    pendingRequests: joinRequests.map((r) => ({
      id: r.id,
      orgName: r.org.name,
      orgType: r.org.type,
      status: r.status,
    })),
  };
}

/**
 * Заявка сотрудника на вступление в организацию по короткому коду (`Org.joinCode`).
 */
export async function requestJoinByCode(params: {
  userId: string;
  code: string;
  note?: string | null;
}): Promise<{
  ok: boolean;
  status: "ALREADY_MEMBER" | "PENDING" | "NOT_FOUND";
  orgId?: string;
  orgName?: string;
  message: string;
}> {
  const normalized = normalizeJoinCode(params.code);
  if (normalized.length < 4) {
    return {
      ok: false,
      status: "NOT_FOUND",
      message: "Введите корректный код организации",
    };
  }

  const org = await prisma.org.findUnique({
    where: { joinCode: normalized },
    select: { id: true, name: true, type: true },
  });
  if (!org) {
    return {
      ok: false,
      status: "NOT_FOUND",
      message: "Организация с таким кодом не найдена. Проверьте код у руководителя.",
    };
  }

  const existing = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: params.userId, orgId: org.id } },
  });
  if (existing) {
    return {
      ok: true,
      status: "ALREADY_MEMBER",
      orgId: org.id,
      orgName: org.name,
      message: `Вы уже состоите в «${org.name}» — переключаем рабочее пространство.`,
    };
  }

  await prisma.orgJoinRequest.upsert({
    where: { orgId_userId: { orgId: org.id, userId: params.userId } },
    update: {
      status: "PENDING",
      note: params.note?.trim().slice(0, 140) || null,
      reviewedAt: null,
      reviewedById: null,
    },
    create: {
      orgId: org.id,
      userId: params.userId,
      status: "PENDING",
      note: params.note?.trim().slice(0, 140) || null,
    },
  });

  // Уведомляем владельцев (и HR с правом TEAM) о новой заявке в команду
  const [requester, orgMembers] = await Promise.all([
    prisma.user.findUnique({
      where: { id: params.userId },
      select: { name: true, email: true },
    }),
    prisma.membership.findMany({
      where: { orgId: org.id },
      select: { userId: true, role: true, permissions: true },
    }),
  ]);
  const approvers = orgMembers.filter(
    (m) =>
      m.role === "OWNER" ||
      m.role === "ADMIN" ||
      (org.type === "CLIENT" && parsePermissions(m.permissions).includes("TEAM")),
  );
  const reqName = requester?.name?.trim() || requester?.email || "Новый сотрудник";
  const settingsUrl = org.type === "AGENCY" ? "/agency/settings" : "/hr/settings";
  await Promise.all(
    approvers.map((m) =>
      notify(m.userId, {
        kind: "JOIN_REQUEST",
        title: `🔑 Заявка в команду «${org.name}»`,
        body: [
          `${reqName} запросил доступ в «${org.name}» по коду организации.`,
          params.note ? `Комментарий: ${params.note.trim().slice(0, 140)}` : "",
          "Подтвердите или отклоните заявку в настройках команды.",
        ]
          .filter(Boolean)
          .join("\n"),
        url: settingsUrl,
        buttonText: "Открыть настройки команды",
      }).catch(() => {}),
    ),
  );

  return {
    ok: true,
    status: "PENDING",
    orgId: org.id,
    orgName: org.name,
    message: `Заявка в «${org.name}» отправлена — как только руководитель подтвердит доступ, организация появится в переключателе.`,
  };
}

/**
 * Создаёт персональную одноразовую (или многоразовую) ссылку-приглашение в организацию.
 */
export async function createOrgInvite(params: {
  orgId: string;
  createdById: string;
  role: "OWNER" | "ADMIN" | "MANAGER" | "SUPERVISOR";
  permissions: Permission[];
  department?: string | null;
  ttlHours?: number;
  maxUses?: number;
}) {
  const token = crypto.randomBytes(16).toString("base64url");
  const ttl = params.ttlHours ?? 72;
  const expiresAt = new Date(Date.now() + ttl * 3600_000);

  return prisma.orgInvite.create({
    data: {
      orgId: params.orgId,
      token,
      role: params.role,
      permissions: serializePermissions(params.permissions),
      department: params.department?.trim().slice(0, 100) || null,
      createdById: params.createdById,
      maxUses: Math.max(1, Math.min(50, params.maxUses ?? 1)),
      expiresAt,
    },
    include: { org: { select: { name: true, type: true } } },
  });
}

/**
 * Принимает инвайт-ссылку и мгновенно выдаёт пользователю доступ к организации.
 */
export async function redeemOrgInvite(params: {
  userId: string;
  token: string;
}): Promise<{
  ok: boolean;
  orgId?: string;
  orgName?: string;
  orgType?: string;
  error?: string;
}> {
  return prisma.$transaction(async (tx) => {
    const invite = await tx.orgInvite.findUnique({
      where: { token: params.token },
      include: { org: { select: { id: true, name: true, type: true } } },
    });
    if (!invite) {
      return { ok: false, error: "Ссылка-приглашение не найдена." };
    }
    if (invite.expiresAt < new Date()) {
      return {
        ok: false,
        error: "Срок действия приглашения истёк — попросите новую ссылку у руководителя.",
      };
    }
    if (invite.usedCount >= invite.maxUses) {
      return { ok: false, error: "Эта ссылка-приглашение уже использована." };
    }

    const existingMembership = await tx.membership.findUnique({
      where: { userId_orgId: { userId: params.userId, orgId: invite.orgId } },
    });

    // Не сжигаем слот инвайта и не понижаем уже действующего OWNER или ADMIN организации
    if (
      existingMembership &&
      (existingMembership.role === "OWNER" ||
        (existingMembership.role === "ADMIN" && invite.role !== "OWNER"))
    ) {
      return {
        ok: true,
        orgId: invite.org.id,
        orgName: invite.org.name,
        orgType: invite.org.type,
      };
    }

    // Атомарно резервируем слот инвайта (защита от гонки и превышения maxUses)
    const claimed = await tx.orgInvite.updateMany({
      where: { id: invite.id, usedCount: { lt: invite.maxUses } },
      data: { usedCount: { increment: 1 } },
    });
    if (claimed.count === 0) {
      return { ok: false, error: "Эта ссылка-приглашение уже использована." };
    }

    await tx.membership.upsert({
      where: { userId_orgId: { userId: params.userId, orgId: invite.orgId } },
      update: {
        role: invite.role,
        permissions: invite.permissions,
        ...(invite.department ? { department: invite.department } : {}),
      },
      create: {
        userId: params.userId,
        orgId: invite.orgId,
        role: invite.role,
        permissions: invite.permissions,
        department: invite.department,
      },
    });

    await tx.orgJoinRequest.updateMany({
      where: { orgId: invite.orgId, userId: params.userId, status: "PENDING" },
      data: { status: "APPROVED", reviewedAt: new Date() },
    });

    return {
      ok: true,
      orgId: invite.org.id,
      orgName: invite.org.name,
      orgType: invite.org.type,
    };
  });
}
