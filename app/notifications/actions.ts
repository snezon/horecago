"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { markRead } from "@/lib/domain/notifications";

export async function openNotification(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id"));
  const url = String(formData.get("url") || "/");
  await markRead(user.id, id);
  redirect(url);
}
