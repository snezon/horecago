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
import { notify } from "@/lib/domain/notify";
import { normalizeDigits } from "@/lib/domain/verification";
import {
  normalizeAgencyVatRate,
  validateRussianBankAccount,
  validateRussianBik,
  validateRussianCorrAccount,
  validateRussianKpp,
  validateRussianOrgInn,
} from "@/lib/domain/agency-requisites";

async function requireAgencyAdmin() {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");
  const [org, membership] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: agencyId } },
    }),
  ]);
  if (!org) redirect("/onboarding/agency");
  if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
    redirect("/agency/settings?error=owner_only");
  }
  return { user, agencyId, org, membership };
}

export async function updateAgencyRequisites(formData: FormData) {
  const { agencyId, org } = await requireAgencyAdmin();

  const name = String(formData.get("name") ?? "").trim() || org.name;
  const legalName = String(formData.get("legalName") ?? "").trim().slice(0, 160) || null;
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const kpp = normalizeDigits(String(formData.get("kpp") ?? ""), 9) || null;
  const edoId = String(formData.get("edoId") ?? "").trim().slice(0, 80) || null;
  const bankAccount = normalizeDigits(String(formData.get("bankAccount") ?? ""), 20) || null;
  const bankBik = normalizeDigits(String(formData.get("bankBik") ?? ""), 9) || null;
  const bankName = String(formData.get("bankName") ?? "").trim().slice(0, 160) || null;
  const bankCorrAccount = normalizeDigits(String(formData.get("bankCorrAccount") ?? ""), 20) || null;
  const vatRate = normalizeAgencyVatRate(formData.get("vatRate"));
  const cityInput = String(formData.get("city") ?? "").trim() || org.city || "Москва";
  const address = String(formData.get("address") ?? "").trim() || null;

  if (inn && !validateRussianOrgInn(inn)) {
    redirect("/agency/settings?error=invalid_inn#requisites");
  }
  if (kpp && !validateRussianKpp(kpp)) {
    redirect("/agency/settings?error=invalid_kpp#requisites");
  }
  if (bankAccount && !validateRussianBankAccount(bankAccount)) {
    redirect("/agency/settings?error=invalid_bank_account#requisites");
  }
  if (bankBik && !validateRussianBik(bankBik)) {
    redirect("/agency/settings?error=invalid_bik#requisites");
  }
  if (bankCorrAccount && !validateRussianCorrAccount(bankCorrAccount)) {
    redirect("/agency/settings?error=invalid_corr_account#requisites");
  }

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
      kpp: inn && inn.length === 12 ? null : kpp,
      edoId,
      bankAccount,
      bankBik,
      bankName,
      bankCorrAccount,
      vatRate: vatRate ?? 0,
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
  redirect("/agency/settings?saved=1#requisites");
}

export async function regenerateAgencyJoinCode() {
  const { agencyId } = await requireAgencyAdmin();
  await rotateOrgJoinCode(agencyId);
  revalidatePath("/agency/settings");
}

export async function createAgencyOrgInvite(formData: FormData) {
  const { user, agencyId } = await requireAgencyAdmin();
  const roleRaw = String(formData.get("role") ?? "MANAGER");
  const role = roleRaw === "ADMIN" ? "ADMIN" : "MANAGER";
  const department = String(formData.get("department") ?? "").trim() || null;
  const rawMaxUses = Number(formData.get("maxUses") ?? 1);
  const maxUses = Number.isFinite(rawMaxUses)
    ? Math.max(1, Math.min(20, Math.round(rawMaxUses)))
    : 1;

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
  const { agencyId } = await requireAgencyAdmin();
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return;
  await prisma.orgInvite.deleteMany({ where: { id, orgId: agencyId } });
  revalidatePath("/agency/settings");
  redirect("/agency/settings?saved=team");
}

export async function approveAgencyJoinRequest(formData: FormData) {
  const { user, agencyId, org } = await requireAgencyAdmin();
  const requestId = String(formData.get("requestId") ?? "").trim();
  const roleRaw = String(formData.get("role") ?? "MANAGER");
  const role = roleRaw === "ADMIN" ? "ADMIN" : "MANAGER";
  if (!requestId) return;

  const req = await prisma.orgJoinRequest.findFirst({
    where: { id: requestId, orgId: agencyId, status: "PENDING" },
  });
  if (!req) return;

  const [targetUser, existingMembership] = await Promise.all([
    prisma.user.findUnique({
      where: { id: req.userId },
      select: { role: true, workerProfile: { select: { userId: true } } },
    }),
    prisma.membership.findUnique({
      where: { userId_orgId: { userId: req.userId, orgId: agencyId } },
      select: { role: true },
    }),
  ]);

  // H-3: не перезаписываем роль/права уже действующего участника агентства через старый OrgJoinRequest
  await prisma.$transaction([
    ...(!existingMembership
      ? [
          prisma.membership.create({
            data: {
              userId: req.userId,
              orgId: agencyId,
              role,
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
    ...(targetUser && targetUser.role === "WORKER" && !targetUser.workerProfile
      ? [
          prisma.user.update({
            where: { id: req.userId },
            data: { role: "AGENCY" },
          }),
          prisma.session.updateMany({
            where: { userId: req.userId },
            data: { activeOrgId: agencyId },
          }),
        ]
      : []),
  ]);

  await createNotification({
    userId: req.userId,
    kind: "JOIN_APPROVED",
    title: `Доступ в агентство «${org.name}» подтверждён`,
    body: "Вас добавили в команду HR-агентства. Откройте кабинет агентства.",
    url: "/agency/shifts",
  }).catch(() => {});

  revalidatePath("/agency/settings");
  redirect("/agency/settings?saved=team");
}

export async function rejectAgencyJoinRequest(formData: FormData) {
  const { user, agencyId } = await requireAgencyAdmin();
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
  redirect("/agency/settings?saved=team");
}

export async function removeAgencyTeamMember(formData: FormData) {
  const { user, agencyId, membership } = await requireAgencyAdmin();
  const targetUserId = String(formData.get("userId") ?? "").trim();
  if (!targetUserId || targetUserId === user.id) return;

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId: agencyId } },
  });
  if (!targetMembership || targetMembership.role === "OWNER") return;
  if (targetMembership.role === "ADMIN" && membership.role !== "OWNER") return;

  await prisma.$transaction([
    prisma.membership.deleteMany({
      where: { userId: targetUserId, orgId: agencyId },
    }),
    prisma.session.updateMany({
      where: { userId: targetUserId, activeOrgId: agencyId },
      data: { activeOrgId: null },
    }),
  ]);

  revalidatePath("/agency/settings");
  redirect("/agency/settings?saved=team");
}

export async function transferAgencyOwnership(formData: FormData) {
  const { user, agencyId, org, membership } = await requireAgencyAdmin();
  if (membership.role !== "OWNER") {
    redirect("/agency/settings?error=owner_only");
  }
  const targetUserId = String(formData.get("targetUserId") ?? "").trim();
  if (!targetUserId || targetUserId === user.id) return;

  const targetMembership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: targetUserId, orgId: agencyId } },
  });
  if (!targetMembership) return;

  await prisma.$transaction([
    prisma.membership.update({
      where: { userId_orgId: { userId: targetUserId, orgId: agencyId } },
      data: { role: "OWNER" },
    }),
    prisma.membership.update({
      where: { userId_orgId: { userId: user.id, orgId: agencyId } },
      data: { role: "ADMIN" },
    }),
  ]);

  const prevName = user.name?.trim() || user.email;
  await notify(targetUserId, {
    kind: "JOIN_APPROVED",
    title: `Вы стали владельцем агентства «${org.name}»`,
    body: `${prevName} передал вам права владельца «${org.name}» и перешёл в роль Администратора.`,
    url: "/agency/settings",
    buttonText: "Открыть настройки",
  }).catch(() => {});

  revalidatePath("/agency/settings");
  redirect("/agency/settings?transferred=1");
}
