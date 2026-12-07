function getTelegramConfig(): { token: string; chatId: string } | null {
  const token = process.env.TELEGRAM_BOT_TOKEN || process.env.ADMIN_TG_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || process.env.ADMIN_TG_CHAT_ID;
  if (!token || !chatId) return null;
  return { token, chatId };
}

export async function sendTelegramNotification(
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = getTelegramConfig();
  if (!cfg) {
    return { ok: false, error: "Telegram не настроен в переменных окружения" };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: cfg.chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[telegram] sendMessage failed:", res.status, body);
      return { ok: false, error: `Telegram ответил ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.error("[telegram] network error:", err);
    return { ok: false, error: "Ошибка соединения с Telegram" };
  }
}

const PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_CAPTION_LEN = 1024;

export async function sendTelegramAttachment({
  file,
  caption,
}: {
  file: File;
  caption: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cfg = getTelegramConfig();
  if (!cfg) {
    return { ok: false, error: "Telegram не настроен в переменных окружения" };
  }

  // Если подпись длиннее лимита Telegram (1024 символа), сначала шлём текст отдельным сообщением
  let fileCaption = caption;
  if (caption.length > MAX_CAPTION_LEN) {
    const textSent = await sendTelegramNotification(caption);
    if (!textSent.ok) return textSent;
    fileCaption = `📎 Вложение: ${file.name}`;
  }

  const usePhoto = PHOTO_MIME_TYPES.has(file.type) && file.size <= 9 * 1024 * 1024;
  const method = usePhoto ? "sendPhoto" : "sendDocument";
  const fieldName = usePhoto ? "photo" : "document";

  const fd = new FormData();
  fd.append("chat_id", cfg.chatId);
  fd.append("caption", fileCaption);
  fd.append(fieldName, file, file.name || "attachment");

  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: "POST",
      body: fd,
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`[telegram] ${method} failed:`, res.status, body);
      return { ok: false, error: `Telegram ответил ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.error(`[telegram] ${method} network error:`, err);
    return { ok: false, error: "Ошибка соединения с Telegram" };
  }
}
