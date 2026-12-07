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

export function normalizePhone(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[^\d+]/g, "").slice(0, 20);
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
