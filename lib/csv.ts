/**
 * Безопасное экранирование ячейки CSV (разделитель `;`):
 * - нейтрализует Excel/LibreOffice Formula Injection (=, +, -, @, \t, \r в начале строк),
 * - корректно экранирует кавычки, переносы строк и точки с запятой.
 */
export function csvCell(val: string | number | null | undefined): string {
  if (val == null) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  const normalized = String(val).replace(/[\r\n]+/g, " ").trim();
  const safe = /^[=+\-@\t\r]/.test(normalized) ? `'${normalized}` : normalized;
  if (safe.includes(";") || safe.includes('"') || safe.includes("\n") || safe.includes("\r")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function csvQuotedCell(val: string | number | null | undefined): string {
  if (val == null) return '""';
  if (typeof val === "number") {
    return Number.isFinite(val) ? `"${String(val)}"` : '""';
  }
  const normalized = String(val).replace(/[\r\n]+/g, " ").trim();
  const safe = /^[=+\-@\t\r]/.test(normalized) ? `'${normalized}` : normalized;
  return `"${safe.replace(/"/g, '""')}"`;
}
