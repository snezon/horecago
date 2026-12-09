import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { linkMessengerByToken } from "@/lib/domain/messenger-link";

/**
 * POST /api/max/webhook
 * Обрабатывает события запуска (`bot_started` / `/start`) из MAX Bot API
 * (`https://platform-api.max.ru`) и отправляет кнопку запуска Mini App (`open_app`).
 */
export async function POST(req: NextRequest) {
  const expectedSecret = process.env.MAX_WEBHOOK_SECRET?.trim();
  if (!expectedSecret && process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "webhook secret not configured" }, { status: 503 });
  }
  if (expectedSecret) {
    const provided = req.headers.get("x-max-bot-api-secret") ?? "";
    const a = Buffer.from(provided);
    const b = Buffer.from(expectedSecret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }
  }

  const maxToken = process.env.MAX_BOT_TOKEN?.trim();
  if (!maxToken) {
    return NextResponse.json({ ok: false, error: "MAX_BOT_TOKEN not configured" }, { status: 503 });
  }

  let update: {
    update_type?: string;
    chat_id?: number | string;
    payload?: string;
    user?: { user_id?: number | string; name?: string; username?: string };
    message?: {
      recipient?: { chat_id?: number | string };
      sender?: { user_id?: number | string; name?: string; username?: string };
      body?: { text?: string };
    };
  };
  try {
    update = await req.json();
  } catch {
    return NextResponse.json({ ok: true });
  }

  const chatId = update.chat_id ?? update.message?.recipient?.chat_id;
  const senderUser = update.user ?? update.message?.sender;
  const text = (update.message?.body?.text ?? "").trim();
  const textStartMatch = text.match(/^\/start(?:\s+(\S+))?/i);
  const isStart = update.update_type === "bot_started" || Boolean(textStartMatch) || /^\/app/i.test(text);

  if (chatId && isStart) {
    const startParam = (update.payload?.trim() || textStartMatch?.[1]?.trim() || "");
    const botUsername = process.env.MAX_BOT_USERNAME?.trim() || "id310259579703_1_bot";
    const botContactId = Number(process.env.MAX_BOT_CONTACT_ID || 587462383);

    let replyText =
      "Добро пожаловать в Horeca.tech! Откройте личный кабинет смен, чекина и выплат прямо в MAX:";
    let appPayload = startParam;

    if (startParam.startsWith("link_") && senderUser?.user_id) {
      const linkToken = startParam.slice("link_".length);
      const linked = await linkMessengerByToken({
        token: linkToken,
        platform: "max",
        externalId: String(senderUser.user_id),
        username: senderUser.username ?? null,
      });
      appPayload = "";
      replyText = linked.ok
        ? `✅ MAX подключён к аккаунту Horeca.tech (${linked.userName}).\n\nТеперь уведомления об откликах, подтверждении на смены и ежемесячные отчёты будут приходить прямо сюда.`
        : linked.reason === "already_used"
          ? "Этот MAX-аккаунт уже привязан к другому профилю Horeca.tech. Откройте Mini App ниже."
          : linked.reason === "already_linked"
            ? "К этому аккаунту уже привязан другой MAX. Сначала нажмите «Отвязать» в разделе «Профиль» на сайте."
            : "Ссылка для подключения устарела. Откройте «Профиль» на сайте и нажмите «Подключить MAX» ещё раз.";
    }

    await fetch(`https://platform-api.max.ru/messages?chat_id=${encodeURIComponent(String(chatId))}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: maxToken,
      },
      body: JSON.stringify({
        text: replyText,
        attachments: [
          {
            type: "inline_keyboard",
            payload: {
              buttons: [
                [
                  {
                    type: "open_app",
                    text: "Открыть Horeca.tech",
                    web_app: botUsername,
                    ...(Number.isFinite(botContactId) && botContactId > 0
                      ? { contact_id: botContactId }
                      : {}),
                    ...(appPayload ? { payload: appPayload } : {}),
                  },
                ],
              ],
            },
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true });
}
