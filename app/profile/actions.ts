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
import { unlinkMessenger } from "@/lib/domain/messenger-link";
import { revokeRepresentation } from "@/lib/domain/representation";
import { isSyntheticEmail, normalizePhone } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";

export async function saveStaffProfile(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR" && user.role !== "AGENCY") redirect("/");

  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const rawPhone = String(formData.get("phone") ?? "").trim().slice(0, 40);
  const phone = rawPhone ? normalizePhone(rawPhone) || null : null;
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
  const rl = checkRateLimit({
    key: `email-change:${user.id}`,
    windowMs: 60 * 60_000,
    max: 5,
  });
  if (!rl.allowed) {
    redirect("/profile?emailStatus=rate#email-section");
  }

  const nextEmail = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail) || isSyntheticEmail(nextEmail)) {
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

  // Сохраняем новый адрес в pendingEmail до явного подтверждения по ссылке из письма:
  // опечатка не запрёт пользователя и нельзя занять чужой адрес без владения почтой.
  await prisma.user.update({
    where: { id: user.id },
    data: { pendingEmail: nextEmail },
  });

  const magicRole =
    user.role === "AGENCY" ? "AGENCY" : user.role === "HR" ? "CLIENT" : "WORKER";
  await createMagicLink(
    nextEmail,
    magicRole,
    undefined,
    30,
    "/profile?emailStatus=verified#email-section",
    { purpose: "EMAIL_CHANGE", targetUserId: user.id },
  ).catch(() => {});

  revalidatePath("/profile");
  redirect("/profile?emailStatus=pending#email-section");
}

export async function cancelPendingEmail() {
  const user = await requireUser();
  await prisma.user.update({
    where: { id: user.id },
    data: { pendingEmail: null },
  });
  revalidatePath("/profile");
  redirect("/profile?emailStatus=cancelled#email-section");
}

export async function unlinkMessengerAction(formData: FormData) {
  const user = await requireUser();
  const raw = String(formData.get("platform") ?? "");
  if (raw !== "telegram" && raw !== "max") return;
  // M-1: не даём MiniApp-пользователю с синтетической почтой отвязать единственный мессенджер (самоблокировка)
  const hasOtherMessenger =
    raw === "telegram" ? Boolean(user.maxUserId) : Boolean(user.telegramId);
  if (isSyntheticEmail(user.email) && !hasOtherMessenger) {
    redirect("/profile?emailStatus=need_email_before_unlink#email-section");
  }
  await unlinkMessenger(user.id, raw);
  revalidatePath("/profile");
  revalidatePath("/agency/settings");
  revalidatePath("/notifications");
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
    redirect("/profile?saved=tariff_request#tariff-section");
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

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.representation.updateMany({
      where: { workerId: user.id, agencyId, status: "PENDING" },
      data: { status: "ACTIVE", activatedAt: new Date(), revokedAt: null },
    });
    if (res.count > 0) {
      // Гарантируем WorkerProfile, чтобы сразу после согласия работала загрузка сканов документов (C-8)
      await tx.workerProfile.upsert({
        where: { userId: user.id },
        update: {},
        create: { userId: user.id },
      });
      await tx.agencyInvite.updateMany({
        where: { agencyId, email: user.email.toLowerCase(), status: "PENDING" },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
    }
    return res.count;
  });

  if (updated > 0) {
    await recordConsent(user.id);
  }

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

  await revokeRepresentation(user.id, agencyId);

  revalidatePath("/profile");
  revalidatePath("/agency/workers");
  redirect("/profile?agency=declined");
}
