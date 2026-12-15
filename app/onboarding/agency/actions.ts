"use server";

import { redirect } from "next/navigation";
import { getCurrentSession, requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createOrg } from "@/lib/domain/orgs";
import { agencyIdsOf } from "@/lib/domain/access";
import { normalizePhone } from "@/lib/format";

export async function saveAgencyOnboarding(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");

  const existing = await agencyIdsOf(user.id);
  if (existing.length > 0) redirect("/agency/shifts");

  const name = String(formData.get("name") ?? "").trim();
  const contactName = String(formData.get("contactName") ?? "").trim();
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) || null : null;
  const legalName = String(formData.get("legalName") ?? "").trim() || undefined;
  const inn = String(formData.get("inn") ?? "").replace(/\D/g, "").slice(0, 12) || undefined;
  const city = String(formData.get("city") ?? "").trim().slice(0, 80) || undefined;

  if (!name) redirect("/onboarding/agency?error=name");

  await prisma.user.update({
    where: { id: user.id },
    data: { name: contactName, phone },
  });

  const org = await createOrg({ type: "AGENCY", name, legalName, inn, city, ownerUserId: user.id });
  const session = await getCurrentSession();
  if (session) {
    await prisma.session.update({
      where: { id: session.id },
      data: { activeOrgId: org.id },
    });
  }

  redirect("/agency/shifts");
}
