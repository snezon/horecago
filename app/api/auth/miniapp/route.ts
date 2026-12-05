import { NextRequest, NextResponse } from "next/server";
import { createSession, getCurrentUser } from "@/lib/auth";
import {
  getMiniAppBotToken,
  resolveMiniAppUser,
  verifyMiniAppInitData,
  type MiniAppPlatform,
} from "@/lib/domain/miniapp-auth";
import { checkRateLimit, clientIpOf } from "@/lib/rate-limit";

/**
 * POST /api/auth/miniapp
 * Бесшовная криптографическая авторизация для Telegram и MAX Mini Apps.
 */
export async function POST(req: NextRequest) {
  const rl = checkRateLimit({
    key: `miniapp-auth:${clientIpOf(req)}`,
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!rl.allowed) {
    return NextResponse.json({ ok: false, error: "TOO_MANY_REQUESTS" }, { status: 429 });
  }

  let body: { platform?: string; initData?: string; startParam?: string };
  try {
    body = (await req.json()) as { platform?: string; initData?: string; startParam?: string };
  } catch {
    return NextResponse.json({ ok: false, error: "INVALID_JSON" }, { status: 400 });
  }

  const platform: MiniAppPlatform = body.platform === "max" ? "max" : "telegram";
  const initData = String(body.initData ?? "");
  const botToken = getMiniAppBotToken(platform);

  if (!botToken) {
    return NextResponse.json(
      { ok: false, error: platform === "max" ? "MAX_BOT_NOT_CONFIGURED" : "TG_BOT_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const verified = verifyMiniAppInitData(initData, botToken);
  if (!verified.ok) {
    return NextResponse.json({ ok: false, error: verified.error }, { status: 401 });
  }

  const currentUser = await getCurrentUser();
  const resolved = await resolveMiniAppUser({
    platform,
    payload: verified.user,
    currentUserId: currentUser?.id ?? null,
    extraStartParam: typeof body.startParam === "string" ? body.startParam : null,
  });

  await createSession(resolved.userId, resolved.activeOrgId, { crossSite: true });

  return NextResponse.json({
    ok: true,
    platform,
    role: resolved.role,
    isNew: resolved.isNew,
    linked: resolved.linked,
    redirectTo: resolved.redirectTo,
    joinMessage: resolved.joinMessage,
  });
}
