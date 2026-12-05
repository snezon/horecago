"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { unlink } from "fs/promises";
import path from "path";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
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

  await prisma.representation.updateMany({
    where: { workerId: user.id, agencyId, status: "PENDING" },
    data: { status: "ACTIVE", activatedAt: new Date() },
  });

  revalidatePath("/profile");
  revalidatePath("/agency/workers");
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
}
