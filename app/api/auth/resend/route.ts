import { NextResponse } from "next/server";
import { getCurrentUser, createMagicLink } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { canResendVerification } from "@/lib/domain/registration";
import { isSyntheticEmail } from "@/lib/format";
import { appUrl } from "@/lib/app-url";

/**
 * Отправить подтверждение ещё раз. Не чаще раза в минуту на адрес — иначе
 * кнопка превращается в средство заваливать чужой ящик.
 */
export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appUrl("/login"), 303);
  const basePath = user.role === "AGENCY" ? "/agency/settings" : "/profile";
  if (user.emailVerifiedAt) return NextResponse.redirect(appUrl(basePath), 303);

  // Синтетическую .local-почту (MiniApp) подтверждать письмом нельзя — ведём указать реальную почту (C-2)
  if (isSyntheticEmail(user.email)) {
    return NextResponse.redirect(appUrl("/profile#email-section"), 303);
  }

  if (!(await canResendVerification(user.email))) {
    return NextResponse.redirect(appUrl(`${basePath}?verify=wait`), 303);
  }

  const roleHint = user.role === "HR" ? "CLIENT" : user.role === "AGENCY" ? "AGENCY" : "WORKER";
  // Сохраняем purpose: "REGISTER_VERIFY" + targetUserId, чтобы повторная отправка письма
  // подтверждения не сбрасывала пароль пользователя при переходе по ссылке.
  await createMagicLink(user.email, roleHint, undefined, undefined, undefined, {
    purpose: "REGISTER_VERIFY",
    targetUserId: user.id,
  });
  return NextResponse.redirect(appUrl(`${basePath}?verify=sent`), 303);
}
