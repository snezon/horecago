import { NextRequest, NextResponse } from "next/server";
import { createSession } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { registerWithPassword } from "@/lib/domain/registration";
import { requestJoinByCode, normalizeJoinCode } from "@/lib/domain/workspace";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";
import { safeParseJson } from "@/lib/validation/primitives";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const rl = checkRateLimit({
    key: `register:${clientIpOf(req)}`,
    windowMs: 10 * 60_000,
    max: 10,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много попыток. Попробуйте через несколько минут." },
      { status: 429 },
    );
  }

  const parsedBody = await safeParseJson<{
    email?: unknown;
    password?: unknown;
    role?: unknown;
    joinCode?: unknown;
    joinNote?: unknown;
  }>(req);
  if (!parsedBody.ok) return parsedBody.response;
  const { email, password, role, joinCode, joinNote } = parsedBody.data;
  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  }

  // Если передан код организации — сначала проверяем, что он реально существует,
  // чтобы не создавать лишний аккаунт при опечатке.
  const trimmedCode = typeof joinCode === "string" ? normalizeJoinCode(joinCode) : "";
  if (trimmedCode) {
    const orgExists = await prisma.org.findUnique({
      where: { joinCode: trimmedCode },
      select: { id: true },
    });
    if (!orgExists) {
      return NextResponse.json(
        { error: "Организация с таким кодом не найдена. Проверьте код у руководителя." },
        { status: 400 },
      );
    }
  }

  const result = await registerWithPassword(
    email,
    typeof password === "string" ? password : "",
    trimmedCode ? "WORKER" : String(role ?? "WORKER"),
  );

  if (!result.ok) {
    const errorMsg =
      result.reason === "TOO_SHORT"
        ? "short"
        : result.reason === "BAD_EMAIL"
          ? "Укажите корректный рабочий или личный email."
          : "role";
    return NextResponse.json({ error: errorMsg }, { status: 400 });
  }

  // userId пустой — адрес уже занят. Аккаунт не создаём и о нём не сообщаем:
  // человеку ушла ссылка для входа, ответ тот же, что при успехе.
  if (!result.userId) return NextResponse.json({ ok: true, sent: true });

  await createSession(result.userId);

  let joinMessage: string | undefined;
  if (trimmedCode) {
    const joinRes = await requestJoinByCode({
      userId: result.userId,
      code: trimmedCode,
      note: typeof joinNote === "string" ? joinNote : null,
    });
    if (joinRes.ok) joinMessage = joinRes.message;
  }

  return NextResponse.json({ ok: true, role: trimmedCode ? "WORKER" : role, joinMessage });
}
