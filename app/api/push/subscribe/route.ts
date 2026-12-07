import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { safeParseJson } from "@/lib/validation/primitives";

function isSafePushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "::1"
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = await safeParseJson<{
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const endpoint = String(body?.endpoint ?? "").trim();
  const p256dh = String(body?.keys?.p256dh ?? "").trim();
  const auth = String(body?.keys?.auth ?? "").trim();
  if (!endpoint || !p256dh || !auth || !isSafePushEndpoint(endpoint)) {
    return NextResponse.json({ error: "Неполная или некорректная подписка" }, { status: 400 });
  }

  // Тот же браузер мог подписаться раньше под другим пользователем —
  // перепривязываем запись, а не заводим вторую на тот же endpoint.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { userId: user.id, p256dh, auth },
    create: { userId: user.id, endpoint, p256dh, auth },
  });

  return NextResponse.json({ ok: true });
}
