"use server";

import { redirect } from "next/navigation";
import { requireUser, switchActiveWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { markRead } from "@/lib/domain/notifications";
import { safeRelativePath } from "@/lib/safe-redirect";

export async function openNotification(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const rawUrl = String(formData.get("url") || "/");
  const safeUrl = safeRelativePath(rawUrl) ?? "/";
  if (id) await markRead(user.id, id);

  // Если уведомление ведёт в кабинет отеля или агентства, а активна другая роль
  // (например, одобрили заявку по коду), автоматически переключаем рабочее пространство.
  if (safeUrl.startsWith("/hr") && user.role !== "HR") {
    const clientMembership = await prisma.membership.findFirst({
      where: { userId: user.id, org: { type: "CLIENT" } },
      orderBy: { createdAt: "desc" },
      select: { orgId: true },
    });
    if (clientMembership) {
      await switchActiveWorkspace(clientMembership.orgId);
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
    (safeUrl.startsWith("/shift/") || safeUrl.startsWith("/applications") || safeUrl === "/feed") &&
    user.role !== "WORKER"
  ) {
    await switchActiveWorkspace(null);
  }

  redirect(safeUrl);
}
