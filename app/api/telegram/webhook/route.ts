import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";

/**
 * POST /api/telegram/webhook
 * Обрабатывает /start и deep-link команды в Telegram-боте Horeca.tech
 * и отправляет кнопку запуска Mini App (`web_app`).
 */
export async function POST(req: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (expectedSecret) {
    const provided = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
    const a = Buffer.from(provided);
    const b = Buffer.from(expectedSecret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }
  }

  const botToken = process.env.TELEGRAM_MINIAPP_BOT_TOKEN?.trim();
  if (!botToken) {
    return NextResponse.json({ ok: false, error: "not configured" }, { status: 503 });
  }

  let update: {
    message?: {
      chat?: { id?: number | string };
      from?: { first_name?: string };
      text?: string;
    };
  };
  try {
    update = await req.json();
  } catch {
    return NextResponse.json({ ok: true });
  }

  const msg = update.message;
  const chatId = msg?.chat?.id;
  const text = (msg?.text ?? "").trim();
  if (!chatId) return NextResponse.json({ ok: true });

  // Разбираем `/start <payload>` (например `/start join_xxx` или `/start code_COSMOS-4821`)
  const startMatch = text.match(/^\/start(?:\s+(\S+))?/i);
  if (startMatch || text === "/app" || text === "/shifts") {
    const startParam = startMatch?.[1]?.trim() || "";
    const baseMiniApp = appUrl("/miniapp").toString();
    const targetUrl = startParam
      ? `${baseMiniApp}?startapp=${encodeURIComponent(startParam)}`
      : baseMiniApp;

    const firstName = msg?.from?.first_name ? `, ${msg.from.first_name}` : "";
    const bodyText =
      `Привет${firstName}! 👋\n\n` +
      `Это бот платформы Horeca.tech — смены, чекин, документы и выплаты для отелей, ресторанов, HR-агентств и исполнителей.\n\n` +
      `Нажмите кнопку ниже, чтобы открыть кабинет прямо в Telegram:`;

    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: bodyText,
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Открыть Horeca.tech",
                web_app: { url: targetUrl },
              },
            ],
          ],
        },
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true });
}
