import { NextResponse } from "next/server";
import path from "path";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { getHotelContext } from "@/lib/domain/permissions";
import { sendTelegramAttachment, sendTelegramNotification } from "@/lib/telegram";
import { matchesFileMagic } from "@/lib/file-magic";
import { checkRateLimit } from "@/lib/rate-limit";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 МБ
const ALLOWED_FEEDBACK_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".pdf", ".doc", ".docx"]);

const CATEGORY_LABELS: Record<string, string> = {
  question: "❓ Вопрос",
  idea: "💡 Идея / пожелание",
  bug: "🐞 Ошибка",
};

const ROLE_LABELS: Record<string, string> = {
  HR: "Отель",
  AGENCY: "HR-агентство",
  WORKER: "Исполнитель",
};

export async function POST(request: Request) {
  const csrfDenied = verifySameOriginRequest(request);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Нужно войти в личный кабинет" },
      { status: 401 },
    );
  }

  const rl = checkRateLimit({
    key: `feedback:${user.id}`,
    windowMs: 10 * 60_000,
    max: 10,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Слишком много сообщений за короткое время. Попробуйте чуть позже." },
      { status: 429 },
    );
  }

  let rawCategory = "question";
  let message = "";
  let pagePath = "";
  let attachment: File | null = null;

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ ok: false, error: "Не удалось прочитать форму" }, { status: 400 });
    }
    rawCategory = String(formData.get("category") ?? "question");
    message = String(formData.get("message") ?? "").trim().slice(0, 1500);
    pagePath = String(formData.get("pagePath") ?? "").trim().slice(0, 200);
    const maybeFile = formData.get("file");
    if (maybeFile instanceof File && maybeFile.size > 0) {
      if (maybeFile.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { ok: false, error: "Файл слишком большой — максимум 10 МБ" },
          { status: 400 },
        );
      }
      const ext = (path.extname(maybeFile.name) || "").toLowerCase();
      if (!ALLOWED_FEEDBACK_EXTS.has(ext)) {
        return NextResponse.json(
          { ok: false, error: "Допустимы только изображения (JPG, PNG, WEBP), PDF и DOC/DOCX" },
          { status: 400 },
        );
      }
      const probeBuf = Buffer.from(await maybeFile.arrayBuffer());
      if (!matchesFileMagic(probeBuf, ext)) {
        return NextResponse.json(
          { ok: false, error: "Содержимое файла не соответствует заявленному формату" },
          { status: 400 },
        );
      }
      attachment = maybeFile;
    }
  } else {
    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "Некорректный формат запроса" }, { status: 400 });
    }
    rawCategory = typeof payload.category === "string" ? payload.category : "question";
    message = typeof payload.message === "string" ? payload.message.trim().slice(0, 1500) : "";
    pagePath = typeof payload.pagePath === "string" ? payload.pagePath.trim().slice(0, 200) : "";
  }

  if (message.length < 3 && !attachment) {
    return NextResponse.json(
      { ok: false, error: "Напишите сообщение или прикрепите файл" },
      { status: 400 },
    );
  }

  const categoryLabel = CATEGORY_LABELS[rawCategory] ?? CATEGORY_LABELS.question;

  let orgLine = ROLE_LABELS[user.role] ?? user.role;
  if (user.role === "HR") {
    const ctx = await getHotelContext(user.id);
    if (ctx) {
      const subRole =
        ctx.membership.role === "OWNER"
          ? "Управляющий"
          : ctx.can("AGENCIES")
            ? "HR отеля"
            : ctx.can("SECURITY") && !ctx.can("SHIFTS")
              ? "СБ"
              : "Супервайзер";
      orgLine = [ctx.org.name, subRole, ctx.membership.department].filter(Boolean).join(" · ");
    }
  }

  const contacts = [user.email, user.phone].filter(Boolean).join(" · ");

  const lines = [
    "💬 Horeca.tech — обратная связь из ЛК",
    "",
    `Тип: ${categoryLabel}`,
    `👤 ${user.name || user.email || "Пользователь"} (${orgLine})`,
    contacts ? `📩 ${contacts}` : null,
    pagePath ? `📍 Экран: ${pagePath}` : null,
    message ? "" : null,
    message || null,
    "",
    `🕒 ${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} (МСК)`,
  ].filter((l): l is string => l !== null);

  const text = lines.join("\n");
  const sent = attachment
    ? await sendTelegramAttachment({ file: attachment, caption: text })
    : await sendTelegramNotification(text);

  if (!sent.ok) {
    return NextResponse.json(
      { ok: false, error: "Не удалось отправить сообщение. Попробуйте позже." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true });
}
