import { prisma } from "@/lib/db";
import { getActiveOrgId } from "@/lib/auth";
import { upsertClientOrgForUser } from "@/lib/domain/orgs";

export const PERMISSIONS = [
  "SHIFTS",
  "AGENCIES",
  "SECURITY",
  "CHECKIN",
  "TIMESHEET",
  "ANALYTICS",
  "TEAM",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface PermissionMeta {
  key: Permission;
  label: string;
  description: string;
  premium?: boolean;
}

export const PERMISSION_META: PermissionMeta[] = [
  {
    key: "SHIFTS",
    label: "Заявки и смены",
    description: "Создавать смены, указывать подразделения, грейды и срочность",
  },
  {
    key: "AGENCIES",
    label: "Агентства и ставки",
    description: "Подтверждать кандидатов и ставки от аккредитованных агентств",
  },
  {
    key: "SECURITY",
    label: "Допуски и документы",
    description: "Просматривать паспорта/медкнижки и ставить статус «Допущен / Отклонён»",
  },
  {
    key: "CHECKIN",
    label: "Чекин и оценки",
    description: "Отмечать приход/уход/опоздания и оценивать персонал после смены",
  },
  {
    key: "TIMESHEET",
    label: "Сверка и бухгалтерия",
    description: "Сверять часы, выгружать табель для 1С и УПД XML для Диадока",
  },
  {
    key: "ANALYTICS",
    label: "Аналитика и рейтинги",
    description: "Рейтинги агентств, разброс ставок, Топ и Чёрный списки",
  },
  {
    key: "TEAM",
    label: "Команда и настройки",
    description: "Управлять сотрудниками, галочками доступа, ЦФО, грейдами и договорами",
  },
];

export const ROLE_PRESETS: Record<
  string,
  { label: string; role: "OWNER" | "ADMIN" | "MANAGER" | "SUPERVISOR"; permissions: Permission[] }
> = {
  ADMIN: {
    label: "Администратор (все права, управление командой)",
    role: "ADMIN",
    permissions: [...PERMISSIONS],
  },
  HR: {
    label: "HR отеля",
    role: "MANAGER",
    permissions: ["SHIFTS", "AGENCIES", "SECURITY", "TIMESHEET", "ANALYTICS"],
  },
  SUPERVISOR: {
    label: "Супервайзер смены",
    role: "SUPERVISOR",
    permissions: ["SHIFTS", "CHECKIN", "SECURITY"],
  },
  SECURITY: {
    label: "Служба безопасности (СБ)",
    role: "MANAGER",
    permissions: ["SECURITY"],
  },
  ACCOUNTANT: {
    label: "Бухгалтерия / ЭДО",
    role: "MANAGER",
    permissions: ["TIMESHEET", "ANALYTICS"],
  },
};

const PERMISSION_SET = new Set<string>(PERMISSIONS);

export function parsePermissions(raw: string | null | undefined): Permission[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is Permission => typeof p === "string" && PERMISSION_SET.has(p));
  } catch {
    return [];
  }
}

export function serializePermissions(list: Iterable<Permission>): string {
  const unique = Array.from(new Set(list)).filter((p) => PERMISSION_SET.has(p));
  return JSON.stringify(unique);
}

export function hasPermission(
  member: { role: string; permissions?: string | null } | null | undefined,
  perm: Permission,
): boolean {
  if (!member) return false;
  if (member.role === "OWNER" || member.role === "ADMIN") return true;
  return parsePermissions(member.permissions).includes(perm);
}

/**
 * Серверная проверка ограничения `SUPERVISOR` по службе (`membership.department`):
 * супервайзер, закреплённый за конкретной службой (и без права `AGENCIES`),
 * имеет доступ только к сменам/чекинам своей службы.
 */
export function canAccessDepartment(
  ctx: Pick<HotelContext, "membership" | "can">,
  departmentName: string | null | undefined,
): boolean {
  if (ctx.membership.role !== "SUPERVISOR") return true;
  if (ctx.can("AGENCIES")) return true;
  const scopedDept = ctx.membership.department?.trim().toLowerCase();
  if (!scopedDept) return true;
  return (departmentName ?? "").trim().toLowerCase() === scopedDept;
}

export interface HotelContext {
  org: {
    id: string;
    name: string;
    legalName: string | null;
    inn: string | null;
    kpp: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    edoId: string | null;
    plan: string;
    city: string | null;
    lat: number | null;
    lng: number | null;
    directBalanceRub: number;
    agencyFactoringStatus: string;
    agencyFactoringLimitRub: number;
    agencyPaymentDays: number;
  };
  membership: {
    userId: string;
    orgId: string;
    role: string;
    permissions: Permission[];
    department: string | null;
  };
  isPremium: boolean;
  can: (perm: Permission) => boolean;
}

/**
 * Проверяет, заполнены ли обязательные реквизиты и контакты отеля
 * (название, полное юр. наименование, ИНН 10/12 цифр, адрес объекта и телефон для соискателей).
 */
export function isHotelRequisitesComplete(org: {
  name?: string | null;
  legalName?: string | null;
  inn?: string | null;
  address?: string | null;
  contactPhone?: string | null;
}): boolean {
  const innDigits = (org.inn ?? "").replace(/\D/g, "");
  const phoneDigits = (org.contactPhone ?? "").replace(/\D/g, "");
  return Boolean(
    org.name?.trim() &&
      org.legalName?.trim() &&
      (innDigits.length === 10 || innDigits.length === 12) &&
      org.address?.trim() &&
      phoneDigits.length >= 10,
  );
}

/**
 * Единая точка получения контекста отеля для любого сотрудника (управляющий,
 * HR, супервайзер, СБ, бухгалтер). Если это «старый» HR без организации —
 * автоматически создаёт клиентскую Org с правами OWNER, сохраняя полную
 * обратную совместимость.
 */
export async function getHotelContext(userId: string): Promise<HotelContext | null> {
  const activeOrgId = await getActiveOrgId();
  let membership = activeOrgId
    ? await prisma.membership.findFirst({
        where: { userId, orgId: activeOrgId, org: { type: "CLIENT" } },
        include: { org: true },
      })
    : null;

  if (!membership) {
    membership = await prisma.membership.findFirst({
      where: { userId, org: { type: "CLIENT" } },
      include: { org: true },
      orderBy: { createdAt: "asc" },
    });
  }

  if (!membership) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { hrProfile: true },
    });
    // Автосоздание клиентской Org — только для legacy HR, у которых уже заполнен hrProfile.
    // Для нового пользователя (особенно регистрирующегося по инвайту или коду) НЕ создаём
    // фантомный «Мой отель».
    if (!user || user.role !== "HR" || !user.hrProfile) return null;
    const org = await upsertClientOrgForUser(
      user.id,
      user.hrProfile.hotelName || user.name || "Мой отель",
    );
    membership = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: org.id } },
      include: { org: true },
    });
    if (!membership) return null;
  }

  const perms =
    membership.role === "OWNER" || membership.role === "ADMIN"
      ? [...PERMISSIONS]
      : parsePermissions(membership.permissions);
  const permSet = new Set<Permission>(perms);

  return {
    org: {
      id: membership.org.id,
      name: membership.org.name,
      legalName: membership.org.legalName,
      inn: membership.org.inn,
      kpp: membership.org.kpp,
      address: membership.org.address,
      contactName: membership.org.contactName,
      contactPhone: membership.org.contactPhone,
      contactEmail: membership.org.contactEmail,
      edoId: membership.org.edoId,
      plan: membership.org.plan,
      city: membership.org.city,
      lat: membership.org.lat,
      lng: membership.org.lng,
      directBalanceRub: membership.org.directBalanceRub,
      agencyFactoringStatus: membership.org.agencyFactoringStatus,
      agencyFactoringLimitRub: membership.org.agencyFactoringLimitRub,
      agencyPaymentDays: membership.org.agencyPaymentDays,
    },
    membership: {
      userId: membership.userId,
      orgId: membership.orgId,
      role: membership.role,
      permissions: perms,
      department: membership.department,
    },
    isPremium: membership.org.plan === "PREMIUM",
    can: (perm: Permission) =>
      membership!.role === "OWNER" || membership!.role === "ADMIN" || permSet.has(perm),
  };
}
