/**
 * Проверяет, что переданный путь безопасен для относительного редиректа
 * внутри приложения (блокирует //evil.com, /\evil.com, javascript:, CR/LF и т.п.).
 */
export function safeRelativePath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || /[\r\n\u0000-\u001f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed, "https://horeca.local");
    if (parsed.origin !== "https://horeca.local") return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

/**
 * Очищает имя файла для заголовка Content-Disposition (блокирует инъекцию заголовков и путей).
 */
export function safeDownloadFilename(raw: string, fallback = "export.bin"): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || fallback;
}
