export interface ParsedBounce {
  messageId: string | null;
  recipient: string | null;
  code: string;
  diagnostic: string;
  remoteMta: string | null;
}

function header(raw: string, name: string): string | null {
  const re = new RegExp(`^${name}:[ \\t]*(.*)$`, "im");
  return re.exec(raw)?.[1]?.trim() ?? null;
}

/**
 * Разбирает отчёт о недоставке.
 *
 * Работает по тексту письма, потому что другого источника нет: у Timeweb нет
 * вебхуков об отказах, а порт 25 наружу с нашего VPS закрыт — чужой почтовый
 * сервер напрямую не опросить.
 *
 * Возвращает null для всего, что не окончательный отказ: обычных писем и
 * временных задержек (4.x). Письмо, которое ещё в пути, объявлять
 * недоставленным рано.
 */
export function parseBounce(raw: string): ParsedBounce | null {
  const diagnosticLine = header(raw, "Diagnostic-Code");
  const failed = header(raw, "X-Failed-Recipients");
  if (!diagnosticLine && !failed) return null;

  const diagnostic = (diagnosticLine ?? "").replace(/^smtp;\s*/i, "").trim();

  // Код берём из самой диагностики: в общем Status: часто стоит размытое
  // 5.0.0, а настоящая причина живёт рядом с текстом чужого сервера.
  const fromDiagnostic = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/.exec(diagnostic);
  const fromStatus = header(raw, "Status");
  const code = fromDiagnostic
    ? `${fromDiagnostic[1]}.${fromDiagnostic[2]}.${fromDiagnostic[3]}`
    : (fromStatus ?? "");
  if (!code.startsWith("5")) return null;

  const remote = header(raw, "Remote-MTA");

  return {
    messageId: header(raw, "References"),
    recipient: failed ?? header(raw, "Final-Recipient")?.replace(/^rfc822;\s*/i, "") ?? null,
    code,
    diagnostic,
    remoteMta: remote ? remote.replace(/^dns;\s*/i, "").trim() : null,
  };
}
