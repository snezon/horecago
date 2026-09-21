export type SignupRole = "WORKER" | "AGENCY" | "CLIENT";

/**
 * Роль пользователя в базе. "HR" — отель или ресторан, то самое, что на
 * экране входа названо работодателем, а в ссылке письма — "CLIENT":
 * имя в базе осталось с первой версии и пока не переименовано.
 */
export type UserRole = "WORKER" | "HR" | "AGENCY";

/** Роль ссылки → роль пользователя. */
export function userRoleFor(linkRole: string | null): UserRole {
  if (linkRole === "AGENCY") return "AGENCY";
  if (linkRole === "CLIENT" || linkRole === "HR") return "HR";
  return "WORKER";
}

/**
 * Пустой аккаунт — тот, за которым не стоит ничего: ни профиля, ни членства
 * в организации, ни представления агентством. Человек когда-то запросил
 * ссылку и не дошёл до конца.
 */
export function isBlankAccount(account: {
  hasHrProfile: boolean;
  hasWorkerProfile: boolean;
  membershipCount: number;
  representationCount: number;
}): boolean {
  return (
    !account.hasHrProfile &&
    !account.hasWorkerProfile &&
    account.membershipCount === 0 &&
    account.representationCount === 0
  );
}

/**
 * Новая роль существующего пользователя или null, если менять нечего.
 *
 * Пустому аккаунту роль из ссылки задаёт заново: выбор на экране входа —
 * единственное, что о таком человеке известно, и игнорировать его значит
 * отправить зарегистрировавшийся отель в кабинет соискателя.
 *
 * Заполненный аккаунт не трогаем никогда: случайный выбор «Отель» на экране
 * входа не должен уводить соискателя в чужой кабинет и прятать его профиль.
 */
export function resolveRoleChange(
  currentRole: string,
  linkRole: string | null,
  blank: boolean,
): UserRole | null {
  // "Ссылки без роли" и "роль WORKER" — разные вещи: приглашения и старые
  // ссылки роли не несут вовсе, и принимать их молчание за выбор нельзя.
  if (!linkRole) return null;
  if (!blank) return null;
  const next = userRoleFor(linkRole);
  return next === currentRole ? null : next;
}

/**
 * Куда вести после перехода по ссылке. `roleJustSet` — роль пользователя
 * только что определилась: это либо новая регистрация, либо пустой аккаунт,
 * которому ссылка задала роль. В обоих случаях человека ждёт онбординг.
 */
export function resolveSignupTarget(
  link: { role: string | null; agencyId: string | null },
  roleJustSet: boolean,
): string {
  if (!roleJustSet) return "/";

  switch (link.role) {
    case "AGENCY":
      return "/onboarding/agency";
    case "CLIENT":
      return "/onboarding/hr";
    case "WORKER":
      return "/onboarding/worker";
    default:
      return "/";
  }
}
