"use server";

import { redirect } from "next/navigation";
import {
  requestAdminOtp,
  setAdminSessionCookie,
  verifyAdminOtp,
} from "@/lib/admin-auth";

export async function sendAdminOtpAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email) {
    redirect("/admin/login?error=" + encodeURIComponent("Укажите email администратора."));
  }

  const res = await requestAdminOtp(email);
  if (!res.ok) {
    redirect(
      `/admin/login?email=${encodeURIComponent(email)}&error=${encodeURIComponent(res.message)}`,
    );
  }

  redirect(`/admin/login?email=${encodeURIComponent(email)}&sent=1`);
}

export async function verifyAdminOtpAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = String(formData.get("code") ?? "").trim();

  const res = await verifyAdminOtp(email, code);
  if (!res.ok) {
    redirect(
      `/admin/login?email=${encodeURIComponent(email)}&sent=1&error=${encodeURIComponent(res.message)}`,
    );
  }

  setAdminSessionCookie(res.email);
  redirect("/admin");
}
