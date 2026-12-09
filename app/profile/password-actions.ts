"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentSession, requireUser } from "@/lib/auth";
import { setPassword, removePassword } from "@/lib/domain/password-auth";

function resolvePasswordReturnPath(raw: FormDataEntryValue | null, role: string): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s === "/profile" || s === "/agency/settings") return s;
  return role === "AGENCY" ? "/agency/settings" : "/profile";
}

export async function savePassword(formData: FormData) {
  const user = await requireUser();
  const session = await getCurrentSession();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const basePath = resolvePasswordReturnPath(formData.get("returnTo"), user.role);

  const result = await setPassword(user.id, next, current || null, session?.token ?? null);
  if (result !== "OK") redirect(`${basePath}?password=${result.toLowerCase()}`);

  revalidatePath(basePath);
  redirect(`${basePath}?password=ok`);
}

export async function dropPassword(formData: FormData) {
  const user = await requireUser();
  const session = await getCurrentSession();
  const current = String(formData.get("current") ?? "");
  const basePath = resolvePasswordReturnPath(formData.get("returnTo"), user.role);

  const result = await removePassword(user.id, current, session?.token ?? null);
  if (result !== "OK") redirect(`${basePath}?password=${result.toLowerCase()}`);

  revalidatePath(basePath);
  redirect(`${basePath}?password=removed`);
}
