import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { isSafePushEndpoint } from "@/lib/push";
import { checkRateLimit } from "@/lib/rate-limit";
import { safeParseJson } from "@/lib/validation/primitives";

const MAX_SUBSCRIPTIONS_PER_USER = 10;

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rl = checkRateLimit({
    key: `push-sub:${user.id}`,
    windowMs: 10 * 60_000,
    max: 20,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const parsed = await safeParseJson<{
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const endpoint = String(body?.endpoint ?? "").trim();
  const p256dh = String(body?.keys?.p256dh ?? "").trim();
  const auth = String(body?.keys?.auth ?? "").trim();
  if (!endpoint || !p256dh || !auth || endpoint.length > 1000 || !isSafePushEndpoint(endpoint)) {
    return NextResponse.json({ error: "Неполная или некорректная подписка" }, { status: 400 });
  }

  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { userId: user.id, p256dh, auth },
    create: { userId: user.id, endpoint, p256dh, auth },
  });

  // Ограничиваем число активных подписок на пользователя (защита от DoS на кронах)
  const allSubs = await prisma.pushSubscription.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (allSubs.length > MAX_SUBSCRIPTIONS_PER_USER) {
    const staleIds = allSubs.slice(MAX_SUBSCRIPTIONS_PER_USER).map((s) => s.id);
    await prisma.pushSubscription.deleteMany({ where: { id: { in: staleIds } } });
  }

  return NextResponse.json({ ok: true });
}
