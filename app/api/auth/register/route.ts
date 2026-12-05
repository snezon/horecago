import { NextRequest, NextResponse } from "next/server";
import { createSession } from "@/lib/auth";
import { registerWithPassword } from "@/lib/domain/registration";
import { requestJoinByCode } from "@/lib/domain/workspace";

export async function POST(req: NextRequest) {
  const { email, password, role, joinCode, joinNote } = await req.json();
  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  }

  const result = await registerWithPassword(
    email,
    typeof password === "string" ? password : "",
    String(role ?? "WORKER"),
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.reason === "TOO_SHORT" ? "short" : "role" },
      { status: 400 },
    );
  }

  // userId пустой — адрес уже занят. Аккаунт не создаём и о нём не сообщаем:
  // человеку ушла ссылка для входа, ответ тот же, что при успехе.
  if (!result.userId) return NextResponse.json({ ok: true, sent: true });

  await createSession(result.userId);

  let joinMessage: string | undefined;
  if (typeof joinCode === "string" && joinCode.trim().length >= 4) {
    const joinRes = await requestJoinByCode({
      userId: result.userId,
      code: joinCode,
      note: typeof joinNote === "string" ? joinNote : null,
    });
    if (joinRes.ok) joinMessage = joinRes.message;
  }

  return NextResponse.json({ ok: true, role, joinMessage });
}
