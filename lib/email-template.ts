function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface BrandedEmailOptions {
  badge?: string;
  heading: string;
  paragraphs: string[];
  ctaLabel?: string;
  ctaUrl?: string;
  footnote?: string;
  preheader?: string;
}

/**
 * Единый фирменный HTML-шаблон писем Horeca.tech.
 * Табличная вёрстка с inline-стилями для корректного рендера в Gmail, Яндекс.Почте,
 * Mail.ru, Apple Mail и Outlook.
 */
export function renderBrandedEmail(opts: BrandedEmailOptions): {
  html: string;
  text: string;
} {
  const preheader = opts.preheader || opts.paragraphs[0] || opts.heading;
  const bodyHtml = opts.paragraphs
    .filter((p) => p.trim().length > 0)
    .map(
      (p) =>
        `<p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#374151;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");

  const badgeHtml = opts.badge
    ? `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:#EEF2FF;color:#4338CA;font-size:11px;font-weight:600;letter-spacing:0.02em;margin-bottom:14px;">${escapeHtml(opts.badge)}</span>`
    : "";

  const ctaHtml =
    opts.ctaUrl && opts.ctaLabel
      ? `
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 18px 0;">
          <tr>
            <td align="center" bgcolor="#111111" style="border-radius:999px;">
              <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:999px;">
                ${escapeHtml(opts.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 8px 0;font-size:12px;line-height:1.5;color:#6B7280;word-break:break-all;">
          Если кнопка не открывается, скопируйте ссылку в браузер:<br/>
          <a href="${escapeHtml(opts.ctaUrl)}" target="_blank" style="color:#4F46E5;text-decoration:underline;">${escapeHtml(opts.ctaUrl)}</a>
        </p>
      `
      : "";

  const footnoteHtml = opts.footnote
    ? `<p style="margin:18px 0 0 0;padding-top:16px;border-top:1px solid #F3F4F6;font-size:12px;line-height:1.5;color:#6B7280;">${escapeHtml(opts.footnote)}</p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(opts.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Inter','Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F4F5;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
          <tr>
            <td style="padding:0 8px 18px 8px;">
              <a href="https://horecago.tech" target="_blank" style="text-decoration:none;font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#111111;">
                Horeca<span style="color:#4F46E5;">.tech</span>
              </a>
            </td>
          </tr>
          <tr>
            <td style="background-color:#FFFFFF;border-radius:24px;border:1px solid #E5E7EB;padding:32px 28px;box-shadow:0 4px 20px rgba(0,0,0,0.04);">
              ${badgeHtml}
              <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.015em;color:#111111;">
                ${escapeHtml(opts.heading)}
              </h1>
              ${bodyHtml}
              ${ctaHtml}
              ${footnoteHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 8px 0 8px;font-size:11px;line-height:1.6;color:#9CA3AF;">
              © ${new Date().getFullYear()} Horeca.tech · Платформа управления сменами, HR-агентствами и табелем<br/>
              <a href="https://horecago.tech" style="color:#6B7280;text-decoration:none;">horecago.tech</a> · <a href="mailto:noreply@horecago.tech" style="color:#6B7280;text-decoration:none;">noreply@horecago.tech</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textParts = [
    "Horeca.tech",
    "",
    opts.heading,
    "",
    ...opts.paragraphs.filter((p) => p.trim().length > 0),
  ];
  if (opts.ctaUrl) {
    textParts.push("", `${opts.ctaLabel ? `${opts.ctaLabel}: ` : ""}${opts.ctaUrl}`);
  }
  if (opts.footnote) {
    textParts.push("", opts.footnote);
  }

  return { html, text: textParts.join("\n") };
}
