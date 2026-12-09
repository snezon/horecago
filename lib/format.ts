/**
 * Общие утилиты форматирования и парсинга для всего проекта
 * (чтобы не дублировать их в каждом экране и server action).
 */

export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "??";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/**
 * Каноническая нормализация телефона в E.164 для РФ (`+7XXXXXXXXXX`).
 * Предотвращает дубли аккаунтов из-за форматов `+7 (926) ...`, `8926...`, `7926...`, `926...`.
 */
export function normalizePhone(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 11 && (digits.startsWith("8") || digits.startsWith("7"))) {
    return `+7${digits.slice(1)}`;
  }
  if (digits.length === 10 && digits.startsWith("9")) {
    return `+7${digits}`;
  }
  if (!digits) return "";
  return (cleaned.startsWith("+") ? `+${digits}` : `+${digits}`).slice(0, 20);
}

export function isSyntheticEmail(email: string | null | undefined): boolean {
  const low = (email ?? "").trim().toLowerCase();
  return (
    low.endsWith("@miniapp.horecago.local") ||
    low.endsWith("@agency.horecago.local") ||
    low.endsWith("@horecago.local")
  );
}

/**
 * Техническая заглушка сотрудника без личного кабинета, созданная агентством вручную.
 * В отличие от `@miniapp.horecago.local`, это НЕ живой пользователь Telegram/MAX.
 */
export function isAgencyPlaceholderEmail(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase().endsWith("@agency.horecago.local");
}

const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Запрещает невалидные, синтетические и любые `.local`-адреса в публичной регистрации. */
export function isDisallowedPublicEmail(email: string | null | undefined): boolean {
  const low = (email ?? "").trim().toLowerCase();
  if (!BASIC_EMAIL_RE.test(low)) return true;
  return isSyntheticEmail(low) || low.endsWith(".local");
}

export function parseCoord(raw: FormDataEntryValue | string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/** Форматирует паспорт РФ «4512 123456» из любой строки с цифрами. */
export function formatPassportFull(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}

export const DOC_KIND_LABELS: Record<string, string> = {
  PASSPORT: "Паспорт",
  MED_BOOK: "Медкнижка",
  OTHER: "Другое",
};

export const ROLE_LABELS: Record<string, string> = {
  OWNER: "Владелец",
  ADMIN: "Администратор",
  MANAGER: "Менеджер / HR",
  SUPERVISOR: "Супервайзер",
};
