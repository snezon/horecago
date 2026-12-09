"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentSession, requireUser } from "@/lib/auth";
import { setPassword, removePassword } from "@/lib/domain/password-auth";
import { createMagicLink } from "@/lib/auth-token";
import { isSyntheticEmail } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";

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

/**
 * UX-3: Отправка одноразовой ссылки для сброса забытого пароля на подтверждённую почту.
 */
export async function requestPasswordReset(formData: FormData) {
  const user = await requireUser();
  const basePath = resolvePasswordReturnPath(formData.get("returnTo"), user.role);

  if (isSyntheticEmail(user.email)) {
    redirect(`${basePath}?password=reset_need_email`);
  }

  const rl = checkRateLimit({
    key: `password-reset:${user.id}`,
    windowMs: 10 * 60_000,
    max: 3,
  });
  if (!rl.allowed) {
    redirect(`${basePath}?password=rate_limited`);
  }

  const magicRole =
    user.role === "AGENCY" ? "AGENCY" : user.role === "HR" ? "CLIENT" : "WORKER";
  try {
    const { delivery } = await createMagicLink(
      user.email,
      magicRole,
      undefined,
      30,
      `${basePath}?password=reset_ready`,
      { purpose: "PASSWORD_RESET", targetUserId: user.id },
    );
    if (!delivery.ok) {
      redirect(`${basePath}?password=reset_failed`);
    }
  } catch (err) {
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    redirect(`${basePath}?password=reset_failed`);
  }

  redirect(`${basePath}?password=reset_sent`);
}
