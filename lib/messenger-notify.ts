import crypto from "crypto";
import { appUrl } from "@/lib/app-url";

export interface MessengerPayload {
  title: string;
  body: string;
  url: string;
  buttonText?: string;
}

export interface MessengerTarget {
  telegramId?: string | null;
  maxUserId?: string | null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getLinkSecret(): string {
  const envSecret =
    process.env.MESSENGER_LINK_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ||
    process.env.TELEGRAM_MINIAPP_BOT_TOKEN?.trim();
  if (envSecret && envSecret !== "change-me") {
    return envSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("MESSENGER_LINK_SECRET / SESSION_SECRET must be set in production");
  }
  return "horecago-messenger-link-dev-secret";
}

/**
 * Генерирует компактный подписанный токен (HMAC-SHA256) для привязки Telegram/MAX
 * к существующему веб-аккаунту через `/start link_<token>`.
 * Используем hex-подпись (без `_`), чтобы парсинг по разделителю `_` работал в 100% случаев,
 * и укладываемся в лимит 64 байта Telegram `start` параметра (`link_` + 49 символов = 54 байта).
 */
export function signMessengerLinkToken(userId: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const tsHex = nowSec.toString(36);
  const data = `${userId}.${tsHex}`;
  const sig = crypto
    .createHmac("sha256", getLinkSecret())
    .update(data)
    .digest("hex")
    .slice(0, 16);
  return `${userId}_${tsHex}_${sig}`;
}

export function verifyMessengerLinkToken(
  token: string,
  maxAgeSec = 24 * 3600,
  nowSec = Math.floor(Date.now() / 1000),
): string | null {
  const trimmed = token.trim();
  const lastSep = trimmed.lastIndexOf("_");
  if (lastSep <= 0) return null;
  const prevSep = trimmed.lastIndexOf("_", lastSep - 1);
  if (prevSep <= 0) return null;

  const userId = trimmed.slice(0, prevSep);
  const tsHex = trimmed.slice(prevSep + 1, lastSep);
  const sig = trimmed.slice(lastSep + 1);
  if (!userId || !tsHex || !sig) return null;

  const ts = parseInt(tsHex, 36);
  if (!Number.isFinite(ts) || nowSec - ts > maxAgeSec || ts - nowSec > 300) {
    return null;
  }

  const expected = crypto
    .createHmac("sha256", getLinkSecret())
    .update(`${userId}.${tsHex}`)
    .digest("hex")
    .slice(0, 16);

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return userId;
}

export async function sendTelegramNotification(
  chatId: string,
  payload: MessengerPayload,
): Promise<boolean> {
  const botToken = process.env.TELEGRAM_MINIAPP_BOT_TOKEN?.trim();
  if (!botToken || !chatId) return false;

  const targetUrl = appUrl(payload.url || "/").toString();
  // AI-6: обрезаем исходный plain text ДО escapeHtml(), чтобы никогда не разрезать HTML-теги/сущности
  const safeTitle = escapeHtml(payload.title.slice(0, 300));
  const safeBody = escapeHtml(payload.body.slice(0, 2800));
  const text = `<b>${safeTitle}</b>\n\n${safeBody}`;

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: payload.buttonText || "Открыть в Horeca.tech",
                web_app: { url: targetUrl },
              },
            ],
          ],
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("[messenger-notify] Telegram send failed:", res.status, errText.slice(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[messenger-notify] Telegram error:", err);
    return false;
  }
}

export async function sendMaxNotification(
  maxUserId: string,
  payload: MessengerPayload,
): Promise<boolean> {
  const maxToken = process.env.MAX_BOT_TOKEN?.trim();
  if (!maxToken || !maxUserId) return false;

  const targetUrl = appUrl(payload.url || "/").toString();
  const botUsername = process.env.MAX_BOT_USERNAME?.trim() || "id310259579703_1_bot";
  const botContactId = Number(process.env.MAX_BOT_CONTACT_ID || 587462383);
  const text = `${payload.title}\n\n${payload.body}`;

  try {
    const res = await fetch(
      `https://platform-api.max.ru/messages?user_id=${encodeURIComponent(maxUserId)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: maxToken,
        },
        body: JSON.stringify({
          text: text.slice(0, 3800),
          attachments: [
            {
              type: "inline_keyboard",
              payload: {
                buttons: [
                  [
                    {
                      type: "open_app",
                      text: payload.buttonText || "Открыть в Horeca.tech",
                      web_app: botUsername,
                      ...(Number.isFinite(botContactId) && botContactId > 0
                        ? { contact_id: botContactId }
                        : {}),
                    },
                  ],
                  [
                    {
                      type: "link",
                      text: "Открыть в браузере",
                      url: targetUrl,
                    },
                  ],
                ],
              },
            },
          ],
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("[messenger-notify] MAX send failed:", res.status, errText.slice(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[messenger-notify] MAX error:", err);
    return false;
  }
}

/**
 * Отправляет уведомление пользователю во все привязанные мессенджеры (Telegram и/или MAX).
 * Никогда не бросает исключений наружу.
 */
export async function sendMessengerNotification(
  target: MessengerTarget,
  payload: MessengerPayload,
): Promise<{ telegram: boolean; max: boolean }> {
  const [telegram, max] = await Promise.all([
    target.telegramId ? sendTelegramNotification(target.telegramId, payload) : Promise.resolve(false),
    target.maxUserId ? sendMaxNotification(target.maxUserId, payload) : Promise.resolve(false),
  ]);
  return { telegram, max };
}
