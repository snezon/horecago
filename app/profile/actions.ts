"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { unlink } from "fs/promises";
import path from "path";
import { requireUser } from "@/lib/auth";
import { createMagicLink } from "@/lib/auth-token";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { isAdmin } from "@/lib/domain/access";
import { recordConsent } from "@/lib/domain/consent";
import { revokeRepresentation } from "@/lib/domain/representation";

export async function saveStaffProfile(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR" && user.role !== "AGENCY") redirect("/");

  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const phone = String(formData.get("phone") ?? "").trim().slice(0, 40) || null;
  if (!name) redirect("/profile");

  await prisma.user.update({
    where: { id: user.id },
    data: { name, phone },
  });

  revalidatePath("/profile");
  redirect("/profile?saved=1");
}

export async function updateUserEmail(formData: FormData) {
  const user = await requireUser();
  const nextEmail = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    redirect("/profile?emailStatus=invalid#email-section");
  }
  if (nextEmail === user.email.toLowerCase()) {
    redirect("/profile?emailStatus=same#email-section");
  }
  // Нельзя захватить адрес из ADMIN_EMAILS без подтверждения владельца платформы
  if (isAdmin(nextEmail) && !(isAdmin(user.email) && Boolean(user.emailVerifiedAt))) {
    redirect("/profile?emailStatus=taken#email-section");
  }

  const existing = await prisma.user.findUnique({
    where: { email: nextEmail },
    select: { id: true },
  });
  if (existing && existing.id !== user.id) {
    redirect("/profile?emailStatus=taken#email-section");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { email: nextEmail, emailVerifiedAt: null },
  });

  const magicRole =
    user.role === "AGENCY" ? "AGENCY" : user.role === "HR" ? "CLIENT" : "WORKER";
  await createMagicLink(nextEmail, magicRole).catch(() => {});

  revalidatePath("/profile");
  redirect("/profile?emailStatus=updated#email-section");
}

export async function updateOrgPlan(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/profile");
  const ctx = await getHotelContext(user.id);
  if (!ctx || (ctx.membership.role !== "OWNER" && ctx.membership.role !== "ADMIN")) {
    redirect("/profile");
  }

  const requested = String(formData.get("plan")) === "PREMIUM" ? "PREMIUM" : "FREE";
  // Самостоятельный апгрейд до PREMIUM без биллинга запрещён (только администратор платформы)
  const isPlatformAdmin = isAdmin(user.email) && Boolean(user.emailVerifiedAt);
  if (requested === "PREMIUM" && !isPlatformAdmin) {
    redirect("/profile?saved=tariff#tariff-section");
  }
  await prisma.org.update({
    where: { id: ctx.org.id },
    data: { plan: requested },
  });

  revalidatePath("/profile");
  revalidatePath("/hr/analytics");
  redirect("/profile?saved=tariff#tariff-section");
}

export async function deleteDocument(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id"));
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc || doc.workerId !== user.id) return;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  const filePath = path.join(uploadDir, path.basename(doc.url));
  await unlink(filePath).catch(() => {});
  await prisma.document.delete({ where: { id } });
  revalidatePath("/profile");
}

export async function revokeMyRepresentation(formData: FormData) {
  const user = await requireUser();
  const agencyId = String(formData.get("agencyId"));
  if (!agencyId) return;
  await revokeRepresentation(user.id, agencyId);
  revalidatePath("/profile");
}

export async function acceptAgencyRepresentation(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");
  const agencyId = String(formData.get("agencyId") ?? "").trim();
  if (!agencyId) return;

  await Promise.all([
    recordConsent(user.id),
    prisma.representation.updateMany({
      where: { workerId: user.id, agencyId, status: "PENDING" },
      data: { status: "ACTIVE", activatedAt: new Date() },
    }),
  ]);

  revalidatePath("/profile");
  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/profile?agency=accepted");
}

export async function declineAgencyRepresentation(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");
  const agencyId = String(formData.get("agencyId") ?? "").trim();
  if (!agencyId) return;

  await prisma.representation.updateMany({
    where: { workerId: user.id, agencyId, status: "PENDING" },
    data: { status: "REVOKED", revokedAt: new Date() },
  });

  revalidatePath("/profile");
  revalidatePath("/agency/workers");
  redirect("/profile?agency=declined");
}
