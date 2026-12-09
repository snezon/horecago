import { redirect } from "next/navigation";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { agencyIdsOf, isAdmin } from "@/lib/domain/access";
import { getHotelContext, type HotelContext, type Permission } from "@/lib/domain/permissions";

/**
 * Единая точка проверки прав для Server Actions отеля (HR / Владелец / Админ / Супервайзер / СБ).
 * Гарантирует активную роль HR, наличие клиентской организации и нужного права.
 */
export async function requireHotelPermission(
  perm: Permission,
  fallbackUrl = "/hr",
): Promise<{ user: Awaited<ReturnType<typeof requireUser>>; ctx: HotelContext }> {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can(perm)) redirect(fallbackUrl);
  return { user, ctx };
}

/**
 * Единая точка проверки прав для Server Actions HR-агентства.
 */
export async function requireAgencyContext(): Promise<{
  user: Awaited<ReturnType<typeof requireUser>>;
  agencyId: string;
}> {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");
  return { user, agencyId };
}

/**
 * Единая точка проверки прав администратора платформы:
 * требует подтверждённого email из ADMIN_EMAILS.
 */
export async function requirePlatformAdmin() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.emailVerifiedAt || !isAdmin(user.email)) {
    redirect("/");
  }
  return user;
}

/**
 * Единый логгер некритичных побочных эффектов (уведомления, письма, вебхуки)
 * вместо молчаливого `.catch(() => {})`, чтобы сбои были видны в журналах.
 */
export function logNonCriticalError(context: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[non-critical] ${context}:`, message);
}
