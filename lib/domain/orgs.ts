import { prisma } from "@/lib/db";
import { cityKeyOf } from "@/lib/domain/city";

export type OrgType = "CLIENT" | "AGENCY";
export type MemberRole = "OWNER" | "MANAGER" | "SUPERVISOR";

export async function createOrg(input: {
  type: OrgType;
  name: string;
  legalName?: string;
  inn?: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  ownerUserId: string;
  city?: string | null;
  verified?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const org = await tx.org.create({
      data: {
        type: input.type,
        name: input.name,
        legalName: input.legalName ?? null,
        inn: input.inn ?? null,
        address: input.address ?? null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        city: input.city ?? null,
        cityKey: cityKeyOf(input.city),
        verified: input.verified ?? false,
      },
    });
    await tx.membership.upsert({
      where: { userId_orgId: { userId: input.ownerUserId, orgId: org.id } },
      update: { role: "OWNER" },
      create: { userId: input.ownerUserId, orgId: org.id, role: "OWNER" },
    });
    return org;
  });
}

export async function addMember(
  orgId: string,
  userId: string,
  role: MemberRole,
) {
  await prisma.membership.upsert({
    where: { userId_orgId: { userId, orgId } },
    update: { role },
    create: { userId, orgId, role },
  });
}

/**
 * Создаёт организацию заказчика при первичном онбординге.
 * Если пользователь уже состоит в клиентской организации, обновляет её
 * название/адрес ТОЛЬКО если он OWNER (супервайзер или менеджер не может
 * случайно переименовать отель из своего личного профиля).
 */
export async function upsertClientOrgForUser(
  userId: string,
  name: string,
  extra?: {
    address?: string | null;
    city?: string | null;
    lat?: number | null;
    lng?: number | null;
    preferredOrgId?: string | null;
  },
) {
  let membership = extra?.preferredOrgId
    ? await prisma.membership.findFirst({
        where: { userId, orgId: extra.preferredOrgId, org: { type: "CLIENT" } },
        include: { org: true },
      })
    : null;

  if (!membership) {
    membership = await prisma.membership.findFirst({
      where: { userId, org: { type: "CLIENT" } },
      include: { org: true },
    });
  }

  if (!membership) {
    return createOrg({
      type: "CLIENT",
      name,
      address: extra?.address ?? null,
      city: extra?.city ?? null,
      lat: extra?.lat ?? null,
      lng: extra?.lng ?? null,
      ownerUserId: userId,
      verified: false,
    });
  }

  if (membership.role !== "OWNER") {
    return membership.org;
  }

  return prisma.org.update({
    where: { id: membership.orgId },
    data: {
      name,
      ...(extra?.address ? { address: extra.address } : {}),
      ...(extra?.city ? { city: extra.city, cityKey: cityKeyOf(extra.city) } : {}),
      ...(extra?.lat !== undefined && extra.lat !== null ? { lat: extra.lat } : {}),
      ...(extra?.lng !== undefined && extra.lng !== null ? { lng: extra.lng } : {}),
    },
  });
}
