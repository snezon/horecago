"use server";

import { redirect } from "next/navigation";
import { requireUser, switchActiveWorkspace } from "@/lib/auth";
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
