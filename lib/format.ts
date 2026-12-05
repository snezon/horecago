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
