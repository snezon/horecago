import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";

/**
 * POST /api/max/webhook
 * Обрабатывает события запуска (`bot_started` / `/start`) из MAX Bot API
 * (`https://platform-api2.max.ru`) и отправляет кнопку запуска Mini App (`open_app`).
 */
export async function POST(req: NextRequest) {
  const expectedSecret = process.env.MAX_WEBHOOK_SECRET?.trim();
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
    user?: { user_id?: number | string; name?: string };
    message?: {
      recipient?: { chat_id?: number | string };
      sender?: { user_id?: number | string; name?: string };
      body?: { text?: string };
    };
  };
  try {
    update = await req.json();
  } catch {
    return NextResponse.json({ ok: true });
  }

  const chatId = update.chat_id ?? update.message?.recipient?.chat_id;
  const text = (update.message?.body?.text ?? "").trim();
  const isStart = update.update_type === "bot_started" || /^\/start/i.test(text);

  if (chatId && isStart) {
    const startParam = update.payload?.trim() || "";
    const baseMiniApp = appUrl("/miniapp").toString();
    const targetUrl = startParam
      ? `${baseMiniApp}?platform=max&startapp=${encodeURIComponent(startParam)}`
      : `${baseMiniApp}?platform=max`;

    await fetch(`https://platform-api2.max.ru/messages?chat_id=${encodeURIComponent(String(chatId))}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: maxToken,
      },
      body: JSON.stringify({
        text: "Добро пожаловать в Horeca.tech! Откройте личный кабинет смен, чекина и выплат прямо в MAX:",
        attachments: [
          {
            type: "inline_keyboard",
            payload: {
              buttons: [
                [
                  {
                    type: "open_app",
                    text: "Открыть Horeca.tech",
                    url: targetUrl,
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
