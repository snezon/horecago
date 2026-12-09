"use server";

import { redirect } from "next/navigation";
import { requireUser, switchActiveWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redeemOrgInvite } from "@/lib/domain/workspace";

export async function acceptOrgInviteAction(formData: FormData) {
  const user = await requireUser();
  const token = String(formData.get("token") ?? "").trim();
  if (!token) redirect("/");

  const res = await redeemOrgInvite({ userId: user.id, token });
  if (!res.ok || !res.orgId) {
    redirect(`/join/${encodeURIComponent(token)}?error=${encodeURIComponent(res.error || "Ошибка")}`);
  }

  const sw = await switchActiveWorkspace(res.orgId);
  redirect(sw.redirectTo || (res.orgType === "AGENCY" ? "/agency/shifts" : "/hr"));
}

/**
 * Переключает активное рабочее пространство на организацию, в которой пользователь уже состоит (H-3).
 */
export async function openMemberOrgAction(formData: FormData) {
  const user = await requireUser();
  const orgId = String(formData.get("orgId") ?? "").trim();
  if (!orgId) redirect("/");

  const membership = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: user.id, orgId } },
    include: { org: { select: { type: true } } },
  });
  if (!membership) redirect("/");

  const sw = await switchActiveWorkspace(orgId);
  redirect(sw.redirectTo || (membership.org.type === "AGENCY" ? "/agency/shifts" : "/hr"));
}
