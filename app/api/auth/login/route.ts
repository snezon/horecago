import { NextRequest, NextResponse } from "next/server";
import { createMagicLink, createSession, switchActiveWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { attemptPasswordLogin } from "@/lib/domain/password-auth";
import { requestJoinByCode } from "@/lib/domain/workspace";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const rl = checkRateLimit({
    key: `login:${clientIpOf(req)}`,
    windowMs: 10 * 60_000,
    max: 15,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "locked" }, { status: 429 });
  }

  const { email, role, password, joinCode, joinNote, next } = await req.json();
  if (!email || typeof email !== "string") {
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  }

  // Пароль задан — входим им, роль при этом не нужна: у существующего
  // аккаунта она уже есть, и спрашивать её значит дать лишний способ ошибиться.
  if (typeof password === "string" && password.length > 0) {
    const result = await attemptPasswordLogin(email, password);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason === "LOCKED" ? "locked" : "credentials" },
        { status: 401 },
      );
    }
    await createSession(result.userId);

    let joinMessage: string | undefined;
    if (typeof joinCode === "string" && joinCode.trim().length >= 4) {
      const joinRes = await requestJoinByCode({
        userId: result.userId,
        code: joinCode,
        note: typeof joinNote === "string" ? joinNote : null,
      });
      if (!joinRes.ok) {
        return NextResponse.json({ error: joinRes.message }, { status: 404 });
      }
      joinMessage = joinRes.message;
      if (joinRes.status === "ALREADY_MEMBER" && joinRes.orgId) {
        const sw = await switchActiveWorkspace(joinRes.orgId);
        return NextResponse.json({
          ok: true,
          role: "SWITCHED",
          redirectTo: sw.redirectTo,
          joinMessage,
        });
      }
    }

    const user = await prisma.user.findUnique({ where: { id: result.userId } });
    return NextResponse.json({ ok: true, role: user?.role ?? "WORKER", joinMessage });
  }

  const raw = String(role ?? "");
  const validRole =
    raw === "HR" ? "CLIENT" :
    raw === "AGENCY" || raw === "CLIENT" || raw === "WORKER" ? raw :
    undefined;
  // Без внятной роли ссылка раньше уходила пустой, а её получатель молча
  // становился работником — так заказчик и оказывался в кабинете соискателя.
  if (!validRole) {
    return NextResponse.json({ error: "role" }, { status: 400 });
  }

  const safeNext =
    typeof next === "string" && next.startsWith("/") && !next.startsWith("//")
      ? next
      : null;
  const { url, delivery } = await createMagicLink(email, validRole, undefined, undefined, safeNext);
  if (!delivery.ok) {
    return NextResponse.json({ error: "mail" }, { status: 502 });
  }
  // deliveryId — неугадываемый ключ записи о доставке, по нему экран входа
  // узнаёт, что письмо отбили. Это НЕ ссылка входа: её тут не отдаём никогда.
  // In dev (no SMTP): return URL so it shows in UI; in prod hide it.
  return NextResponse.json({
    ok: true,
    url: process.env.SMTP_HOST ? undefined : url,
    deliveryId: delivery.deliveryId,
  });
}
