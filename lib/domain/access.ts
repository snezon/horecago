import { prisma } from "@/lib/db";
import { getActiveOrgId } from "@/lib/auth";

async function orgIdsOf(userId: string, type: "CLIENT" | "AGENCY") {
  const [rows, activeOrgId] = await Promise.all([
    prisma.membership.findMany({
      where: { userId, org: { type } },
      select: { orgId: true },
      orderBy: { createdAt: "asc" },
    }),
    getActiveOrgId(),
  ]);
  const ids = rows.map((r) => r.orgId);
  if (activeOrgId && ids.includes(activeOrgId)) {
    return [activeOrgId, ...ids.filter((id) => id !== activeOrgId)];
  }
  return ids;
}

export function agencyIdsOf(userId: string) {
  return orgIdsOf(userId, "AGENCY");
}

export function clientOrgIdsOf(userId: string) {
  return orgIdsOf(userId, "CLIENT");
}

export function isAdmin(email: string) {
  const list = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}
