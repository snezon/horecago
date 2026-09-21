"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { setPassword, removePassword } from "@/lib/domain/password-auth";

export async function savePassword(formData: FormData) {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");

  const result = await setPassword(user.id, next, current || null);
  if (result !== "OK") redirect(`/profile?password=${result.toLowerCase()}`);

  revalidatePath("/profile");
  redirect("/profile?password=ok");
}

export async function dropPassword(formData: FormData) {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");

  const result = await removePassword(user.id, current);
  if (result !== "OK") redirect(`/profile?password=${result.toLowerCase()}`);

  revalidatePath("/profile");
  redirect("/profile?password=removed");
}
