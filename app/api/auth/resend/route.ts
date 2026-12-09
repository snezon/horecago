import { NextResponse } from "next/server";
import { getCurrentUser, createMagicLink } from "@/lib/auth";
import { canResendVerification } from "@/lib/domain/registration";
import { appUrl } from "@/lib/app-url";

/**
 * Отправить подтверждение ещё раз. Не чаще раза в минуту на адрес — иначе
 * кнопка превращается в средство заваливать чужой ящик.
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appUrl("/login"), 303);
  const basePath = user.role === "AGENCY" ? "/agency/settings" : "/profile";
  if (user.emailVerifiedAt) return NextResponse.redirect(appUrl(basePath), 303);

  if (!(await canResendVerification(user.email))) {
    return NextResponse.redirect(appUrl(`${basePath}?verify=wait`), 303);
  }

  const roleHint = user.role === "HR" ? "CLIENT" : user.role === "AGENCY" ? "AGENCY" : "WORKER";
  await createMagicLink(user.email, roleHint);
  return NextResponse.redirect(appUrl(`${basePath}?verify=sent`), 303);
}
