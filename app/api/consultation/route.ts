import { NextResponse } from "next/server";
import { verifySameOriginJson } from "@/lib/csrf";
import { sendTelegramNotification } from "@/lib/telegram";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";

function clean(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

export async function POST(request: Request) {
  const csrfDenied = verifySameOriginJson(request);
  if (csrfDenied) return csrfDenied;
  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Некорректный формат запроса" }, { status: 400 });
  }

  // Honeypot для защиты от спам-ботов
  if (clean(payload.website, 100)) {
    return NextResponse.json({ ok: true });
  }

  const rl = checkRateLimit({
    key: `consult:${clientIpOf(request)}`,
    windowMs: 10 * 60_000,
    max: 5,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Слишком много заявок за короткое время. Попробуйте через пару минут." },
      { status: 429 },
    );
  }

  const name = clean(payload.name, 100);
  const hotel = clean(payload.hotel, 140);
  const contact = clean(payload.contact, 120);
  const volume = clean(payload.volume, 80);
  const comment = clean(payload.comment, 600);

  if (name.length < 2) {
    return NextResponse.json({ ok: false, error: "Укажите ваше имя" }, { status: 400 });
  }
  if (contact.length < 4) {
    return NextResponse.json(
      { ok: false, error: "Укажите телефон или Telegram для связи" },
      { status: 400 },
    );
  }

  const lines = [
    "🏨 Horeca.tech — заявка на консультацию по внедрению",
    "",
    `👤 Имя: ${name}`,
    hotel ? `🏢 Отель / сеть: ${hotel}` : null,
    `📞 Контакт: ${contact}`,
    volume ? `📊 Объём смен: ${volume}` : null,
    comment ? `💬 Комментарий: ${comment}` : null,
    "",
    `🕒 ${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} (МСК)`,
  ].filter((l): l is string => l !== null);

  const sent = await sendTelegramNotification(lines.join("\n"));
  if (!sent.ok) {
    return NextResponse.json(
      { ok: false, error: "Не удалось отправить заявку. Попробуйте чуть позже." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true });
}
