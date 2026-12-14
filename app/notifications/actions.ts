"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser, switchActiveWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { markRead } from "@/lib/domain/notifications";
import { safeRelativePath } from "@/lib/safe-redirect";

export async function openNotification(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const rawUrl = String(formData.get("url") || "/");
  const safeUrl = safeRelativePath(rawUrl) ?? "/";
  if (id) {
    await markRead(user.id, id);
    revalidatePath("/notifications");
    revalidatePath("/", "layout");
  }

  // Если уведомление ведёт в кабинет отеля, проверяем целевую смену/организацию,
  // чтобы мульти-орг пользователь попадал именно в нужный отель без 404 (H-10).
  if (safeUrl.startsWith("/hr")) {
    const hrShiftMatch = safeUrl.match(/^\/hr\/shifts\/([^/?#]+)/);
    let targetOrgId: string | null = null;
    if (hrShiftMatch) {
      const shift = await prisma.shift.findUnique({
        where: { id: hrShiftMatch[1] },
        select: { orgId: true },
      });
      if (shift?.orgId) {
        const hasAccess = await prisma.membership.findUnique({
          where: { userId_orgId: { userId: user.id, orgId: shift.orgId } },
          select: { orgId: true },
        });
        if (hasAccess) targetOrgId = hasAccess.orgId;
      }
    }
    if (targetOrgId) {
      await switchActiveWorkspace(targetOrgId);
    } else if (user.role !== "HR") {
      const clientMembership = await prisma.membership.findFirst({
        where: { userId: user.id, org: { type: "CLIENT" } },
        orderBy: { createdAt: "desc" },
        select: { orgId: true },
      });
      if (clientMembership) {
        await switchActiveWorkspace(clientMembership.orgId);
      }
    }
  } else if (safeUrl.startsWith("/agency") && user.role !== "AGENCY") {
    const agencyMembership = await prisma.membership.findFirst({
      where: { userId: user.id, org: { type: "AGENCY" } },
      orderBy: { createdAt: "desc" },
      select: { orgId: true },
    });
    if (agencyMembership) {
      await switchActiveWorkspace(agencyMembership.orgId);
    }
  } else if (
    (safeUrl.startsWith("/shift/") ||
      safeUrl.startsWith("/applications") ||
      safeUrl.startsWith("/my-shifts") ||
      safeUrl === "/feed") &&
    user.role !== "WORKER"
  ) {
    // Переключаем HR/AGENCY в режим WORKER только если у пользователя действительно есть профиль исполнителя
    const hasWorkerProfile = await prisma.workerProfile.findUnique({
      where: { userId: user.id },
      select: { userId: true },
    });
    if (hasWorkerProfile) {
      await switchActiveWorkspace(null);
    }
  }

  redirect(safeUrl);
}

export async function toggleNewShiftAlerts(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") return;
  const enabled = String(formData.get("enabled") ?? "") === "true";

  await prisma.workerProfile.updateMany({
    where: { userId: user.id },
    data: { notifyNewShifts: enabled },
  });

  revalidatePath("/notifications");
  revalidatePath("/profile");
}
