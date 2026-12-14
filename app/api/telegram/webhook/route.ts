import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";
import { linkMessengerByToken } from "@/lib/domain/messenger-link";

/**
 * POST /api/telegram/webhook
 * Обрабатывает /start и deep-link команды в Telegram-боте Horeca.tech
 * и отправляет кнопку запуска Mini App (`web_app`).
 */
export async function POST(req: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expectedSecret && process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "webhook secret not configured" }, { status: 503 });
  }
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
      from?: { id?: number | string; first_name?: string; username?: string };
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

  // Разбираем `/start <payload>` (например `/start link_xxx`, `/start join_xxx` или `/start code_COSMOS-4821`)
  const startMatch = text.match(/^\/start(?:\s+(\S+))?/i);
  if (startMatch || text === "/app" || text === "/shifts") {
    const startParam = startMatch?.[1]?.trim() || "";
    const baseMiniApp = appUrl("/miniapp").toString();

    // Привязка Telegram к существующему веб-аккаунту для уведомлений
    if (startParam.startsWith("link_")) {
      const linkToken = startParam.slice("link_".length);
      const tgUserId = String(msg?.from?.id ?? chatId);
      const linked = await linkMessengerByToken({
        token: linkToken,
        platform: "telegram",
        externalId: tgUserId,
        username: msg?.from?.username ?? null,
      });

      const replyText = linked.ok
        ? `✅ Telegram подключён к аккаунту Horeca.tech (${linked.userName}).\n\nТеперь уведомления о новых сменах, откликах, подтверждениях и ежемесячных отчётах будут приходить прямо сюда.`
        : linked.reason === "already_used"
          ? "Этот Telegram уже привязан к другому аккаунту Horeca.tech. Откройте Mini App, чтобы войти в него."
          : linked.reason === "already_linked"
            ? "К этому аккаунту уже привязан другой Telegram. Сначала нажмите «Отвязать» в разделе «Профиль» на сайте."
            : "Ссылка для подключения устарела. Откройте раздел «Профиль» на сайте и нажмите «Подключить Telegram» ещё раз.";

      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: replyText,
          reply_markup: {
            inline_keyboard: [[{ text: "Открыть Horeca.tech", web_app: { url: baseMiniApp } }]],
          },
        }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});

      return NextResponse.json({ ok: true });
    }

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
