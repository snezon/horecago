/**
 * Что принимаем как фото профиля. Список разрешённого, а не запрещённого:
 * новый опасный формат иначе попадает внутрь сам собой.
 */
const ALLOWED = [".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"];

export function isAllowedPhoto(filename: string): boolean {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return false;
  return ALLOWED.includes(filename.slice(dot).toLowerCase());
}
