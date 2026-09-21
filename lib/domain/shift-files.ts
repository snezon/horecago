/**
 * Что можно приложить к смене: схема прохода, инструкция, фото входа.
 * Список разрешённого, а не запрещённого — новый опасный формат иначе
 * попадает внутрь сам собой.
 */
const ALLOWED = [".pdf", ".doc", ".docx", ".jpg", ".jpeg", ".png", ".heic", ".webp"];

export function isAllowedShiftFile(filename: string): boolean {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return false;
  return ALLOWED.includes(filename.slice(dot).toLowerCase());
}
