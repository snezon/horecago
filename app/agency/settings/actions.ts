"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { createOrgInvite, rotateOrgJoinCode } from "@/lib/domain/workspace";
import { geocodeAddress } from "@/lib/domain/geo";
import { cityKeyOf } from "@/lib/domain/city";
import { createNotification } from "@/lib/domain/notifications";
import { normalizeDigits } from "@/lib/domain/verification";

async function requireAgencyContext() {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");
  const org = await prisma.org.findUnique({ where: { id: agencyId } });
  if (!org) redirect("/onboarding/agency");
  return { user, agencyId, org };
}

export async function updateAgencyRequisites(formData: FormData) {
  const { agencyId, org } = await requireAgencyContext();

  const name = String(formData.get("name") ?? "").trim() || org.name;
  const legalName = String(formData.get("legalName") ?? "").trim() || null;
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const kpp = normalizeDigits(String(formData.get("kpp") ?? ""), 9) || null;
  const edoId = String(formData.get("edoId") ?? "").trim().slice(0, 80) || null;
  const cityInput = String(formData.get("city") ?? "").trim() || org.city || "Москва";
  const address = String(formData.get("address") ?? "").trim() || null;

  let lat: number | undefined;
  let lng: number | undefined;
  let city = cityInput;
  if (address && (address !== org.address || org.lat === null || org.lng === null)) {
    const geo = await geocodeAddress(address, cityInput);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
      if (geo.city) city = geo.city;
    }
  }

  await prisma.org.update({
    where: { id: agencyId },
    data: {
      name,
      legalName,
      inn,
      kpp,
      edoId,
      address,
      city,
      cityKey: cityKeyOf(city),
      ...(lat !== undefined ? { lat } : {}),
      ...(lng !== undefined ? { lng } : {}),
    },
  });

  revalidatePath("/agency/settings");
  revalidatePath("/agency/shifts");
  revalidatePath("/agency/finance");
  redirect("/agency/settings?saved=1");
}

export async function regenerateAgencyJoinCode() {
  const { agencyId } = await requireAgencyContext();
  await rotateOrgJoinCode(agencyId);
  revalidatePath("/agency/settings");
}

export async function createAgencyOrgInvite(formData: FormData) {
  const { user, agencyId } = await requireAgencyContext();
  const roleRaw = String(formData.get("role") ?? "MANAGER");
  const role = roleRaw === "OWNER" ? "OWNER" : "MANAGER";
  const department = String(formData.get("department") ?? "").trim() || null;
  const maxUses = Math.max(1, Math.min(20, Number(formData.get("maxUses") ?? 1)));

  await createOrgInvite({
    orgId: agencyId,
    createdById: user.id,
    role,
    permissions: [],
    department,
    maxUses,
    ttlHours: 72,
  });

  revalidatePath("/agency/settings");
}

export async function revokeAgencyOrgInvite(formData: FormData) {
  const { agencyId } = await requireAgencyContext();
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return;
  await prisma.orgInvite.deleteMany({ where: { id, orgId: agencyId } });
  revalidatePath("/agency/settings");
}

export async function approveAgencyJoinRequest(formData: FormData) {
  const { user, agencyId, org } = await requireAgencyContext();
  const requestId = String(formData.get("requestId") ?? "").trim();
  const roleRaw = String(formData.get("role") ?? "MANAGER");
  const role = roleRaw === "OWNER" ? "OWNER" : "MANAGER";
  if (!requestId) return;

  const req = await prisma.orgJoinRequest.findFirst({
    where: { id: requestId, orgId: agencyId, status: "PENDING" },
  });
  if (!req) return;

  await prisma.$transaction([
    prisma.membership.upsert({
      where: { userId_orgId: { userId: req.userId, orgId: agencyId } },
      update: {
        role,
        ...(req.note ? { department: req.note } : {}),
      },
      create: {
        userId: req.userId,
        orgId: agencyId,
        role,
        department: req.note,
      },
    }),
    prisma.orgJoinRequest.update({
      where: { id: req.id },
      data: {
        status: "APPROVED",
        reviewedById: user.id,
        reviewedAt: new Date(),
      },
    }),
  ]);

  await createNotification({
    userId: req.userId,
    kind: "JOIN_APPROVED",
    title: `Доступ в агентство «${org.name}» подтверждён`,
    body: "Вас добавили в команду HR-агентства. Переключите организацию в шапке сайта.",
    url: "/agency/shifts",
  }).catch(() => {});

  revalidatePath("/agency/settings");
}

export async function rejectAgencyJoinRequest(formData: FormData) {
  const { user, agencyId } = await requireAgencyContext();
  const requestId = String(formData.get("requestId") ?? "").trim();
  if (!requestId) return;

  await prisma.orgJoinRequest.updateMany({
    where: { id: requestId, orgId: agencyId, status: "PENDING" },
    data: {
      status: "REJECTED",
      reviewedById: user.id,
      reviewedAt: new Date(),
    },
  });

  revalidatePath("/agency/settings");
}

export async function removeAgencyTeamMember(formData: FormData) {
  const { user, agencyId } = await requireAgencyContext();
  const targetUserId = String(formData.get("userId") ?? "").trim();
  if (!targetUserId || targetUserId === user.id) return;

  await prisma.membership.deleteMany({
    where: { userId: targetUserId, orgId: agencyId },
  });

  revalidatePath("/agency/settings");
}
