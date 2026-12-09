import crypto from "crypto";
import { prisma } from "@/lib/db";
import { redeemOrgInvite, requestJoinByCode } from "@/lib/domain/workspace";

export type MiniAppPlatform = "telegram" | "max";

export interface MiniAppUserPayload {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  username: string | null;
  startParam: string | null;
  authDate: number;
}

/**
 * Криптографическая проверка `initData` (HMAC-SHA256 по стандарту WebAppData)
 * для Telegram Mini Apps и MAX Mini Apps.
 *
 * 1) Извлекает `hash` и проверяет `auth_date` (не старше `maxAgeSec`)
 * 2) Сортирует пары `key=value` по ключу и склеивает через `\n`
 * 3) Считает `secretKey = HMAC_SHA256("WebAppData", botToken)`
 * 4) Сравнивает `HMAC_SHA256(secretKey, dataCheckString)` с `hash` в постоянном времени
 */
export function verifyMiniAppInitData(
  initData: string,
  botToken: string,
  maxAgeSec = 3_600,
  nowSec = Math.floor(Date.now() / 1000),
): { ok: true; user: MiniAppUserPayload } | { ok: false; error: string } {
  const raw = initData.trim();
  if (!raw || !botToken.trim()) {
    return { ok: false, error: "MISSING_INIT_DATA" };
  }

  const params = new URLSearchParams(raw);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-fA-F]{64}$/.test(hash)) {
    return { ok: false, error: "INVALID_HASH" };
  }

  const authDate = Number(params.get("auth_date") ?? 0);
  if (
    !Number.isFinite(authDate) ||
    authDate <= 0 ||
    nowSec - authDate > maxAgeSec ||
    authDate - nowSec > 60
  ) {
    return { ok: false, error: "EXPIRED_INIT_DATA" };
  }

  params.delete("hash");
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secretKey = crypto
    .createHmac("sha256", "WebAppData")
    .update(botToken.trim())
    .digest();
  const expectedHex = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(hash.toLowerCase(), "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: "SIGNATURE_MISMATCH" };
  }

  const userJson = params.get("user");
  if (!userJson) {
    return { ok: false, error: "NO_USER_PAYLOAD" };
  }

  let parsed: {
    id?: string | number;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  try {
    parsed = JSON.parse(userJson);
  } catch {
    return { ok: false, error: "INVALID_USER_JSON" };
  }

  if (parsed.id === undefined || parsed.id === null || String(parsed.id).trim() === "") {
    return { ok: false, error: "MISSING_USER_ID" };
  }

  const firstName = String(parsed.first_name ?? "").trim();
  const lastName = String(parsed.last_name ?? "").trim();
  const username = parsed.username ? String(parsed.username).trim() : null;
  const fullName = [firstName, lastName].filter(Boolean).join(" ") || username || "Пользователь";

  return {
    ok: true,
    user: {
      id: String(parsed.id),
      firstName,
      lastName,
      fullName,
      username,
      startParam: params.get("start_param") || null,
      authDate,
    },
  };
}

export function getMiniAppBotToken(platform: MiniAppPlatform): string {
  if (platform === "max") {
    return (process.env.MAX_BOT_TOKEN ?? "").trim();
  }
  return (
    process.env.TELEGRAM_MINIAPP_BOT_TOKEN?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    ""
  );
}

/**
 * Находит или создаёт пользователя Horeca.tech по проверенной подписи
 * Telegram / MAX Mini App. Если пользователь уже вошёл в браузере,
 * аккуратно привязывает мессенджер к текущему аккаунту.
 */
export async function resolveMiniAppUser(params: {
  platform: MiniAppPlatform;
  payload: MiniAppUserPayload;
  currentUserId?: string | null;
  extraStartParam?: string | null;
}): Promise<{
  userId: string;
  role: string;
  activeOrgId: string | null;
  isNew: boolean;
  linked: boolean;
  redirectTo: string;
  joinMessage?: string;
}> {
  const { platform, payload, currentUserId } = params;
  const startParam = (params.extraStartParam || payload.startParam || "").trim();

  let user =
    platform === "telegram"
      ? await prisma.user.findUnique({ where: { telegramId: payload.id } })
      : await prisma.user.findUnique({ where: { maxUserId: payload.id } });

  let isNew = false;
  let linked = false;

  // Привязка к currentUserId допускается только если у него ещё нет другого привязанного ID этого мессенджера
  if (!user && currentUserId) {
    const existingCurrent = await prisma.user.findUnique({
      where: { id: currentUserId },
      select: { id: true, telegramId: true, maxUserId: true },
    });
    const alreadyBoundDifferent =
      existingCurrent &&
      ((platform === "telegram" &&
        existingCurrent.telegramId &&
        existingCurrent.telegramId !== payload.id) ||
        (platform === "max" &&
          existingCurrent.maxUserId &&
          existingCurrent.maxUserId !== payload.id));
    if (existingCurrent && !alreadyBoundDifferent) {
      user = await prisma.user.update({
        where: { id: currentUserId },
        data:
          platform === "telegram"
            ? { telegramId: payload.id, telegramUsername: payload.username }
            : { maxUserId: payload.id, maxUsername: payload.username },
      });
      linked = true;
    }
  }

  if (!user) {
    const syntheticEmail =
      platform === "telegram"
        ? `tg.${payload.id}@miniapp.horecago.local`
        : `max.${payload.id}@miniapp.horecago.local`;

    const existingSynthetic = await prisma.user.findUnique({
      where: { email: syntheticEmail },
      select: { id: true, passwordHash: true },
    });
    if (existingSynthetic) {
      // H-1: если кто-то заранее зарегистрировал синтетический .local-адрес по паролю,
      // при входе реального владельца TG/MAX сбрасываем пароль и отзываем все старые сессии.
      const [updatedUser] = await prisma.$transaction([
        prisma.user.update({
          where: { id: existingSynthetic.id },
          data: {
            ...(platform === "telegram"
              ? { telegramId: payload.id, telegramUsername: payload.username }
              : { maxUserId: payload.id, maxUsername: payload.username }),
            ...(existingSynthetic.passwordHash
              ? {
                  passwordHash: null,
                  failedLogins: 0,
                  lockedUntil: null,
                  pendingEmail: null,
                }
              : {}),
          },
        }),
        ...(existingSynthetic.passwordHash
          ? [prisma.session.deleteMany({ where: { userId: existingSynthetic.id } })]
          : []),
      ]);
      user = updatedUser;
    } else {
      user = await prisma.user.create({
        data: {
          email: syntheticEmail,
          name: payload.fullName,
          role: "WORKER",
          // Синтетическая почта MiniApp не является подтверждённым корпоративным адресом
          emailVerifiedAt: null,
          ...(platform === "telegram"
            ? { telegramId: payload.id, telegramUsername: payload.username }
            : { maxUserId: payload.id, maxUsername: payload.username }),
          workerProfile: {
            create: {
              isLookingForWork: true,
            },
          },
        },
      });
    }
    isNew = !existingSynthetic;
  } else if (
    (platform === "telegram" && user.telegramUsername !== payload.username) ||
    (platform === "max" && user.maxUsername !== payload.username)
  ) {
    await prisma.user.update({
      where: { id: user.id },
      data:
        platform === "telegram"
          ? { telegramUsername: payload.username }
          : { maxUsername: payload.username },
    });
  }

  let activeOrgId: string | null = null;
  let role = user.role;
  let joinMessage: string | undefined;
  let explicitRedirect: string | undefined;

  // Deep-link поддержка:
  // `join_<token>` безопасно принимает токен и из query web_app кнопки бота (/start join_<token>),
  // потому что мы лишь переводим на явный экран подтверждения `/join/<token>` (без молчаливого вступления).
  // А вот `code_` (создание заявки) принимаем строго из подписанного `payload.startParam`.
  const signedStartParam = (payload.startParam ?? "").trim();
  const joinCandidate = signedStartParam.startsWith("join_")
    ? signedStartParam
    : startParam.startsWith("join_")
      ? startParam
      : "";
  if (joinCandidate.startsWith("join_")) {
    const token = joinCandidate.slice("join_".length).trim();
    if (/^[A-Za-z0-9_-]{8,128}$/.test(token)) {
      explicitRedirect = `/join/${encodeURIComponent(token)}`;
    }
  } else if (signedStartParam.startsWith("code_")) {
    const code = signedStartParam.slice("code_".length);
    const res = await requestJoinByCode({ userId: user.id, code });
    if (res.ok) {
      joinMessage = res.message;
      if (res.status === "ALREADY_MEMBER" && res.orgId) {
        activeOrgId = res.orgId;
        const org = await prisma.org.findUnique({ where: { id: res.orgId }, select: { type: true } });
        role = org?.type === "AGENCY" ? "AGENCY" : "HR";
        await prisma.user.update({ where: { id: user.id }, data: { role } });
      }
    }
  }

  if (!activeOrgId) {
    const firstMembership = await prisma.membership.findFirst({
      where: { userId: user.id },
      include: { org: { select: { id: true, type: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (firstMembership && role !== "WORKER") {
      activeOrgId = firstMembership.org.id;
    }
  }

  const redirectTo =
    explicitRedirect ??
    (role === "AGENCY"
      ? "/agency/shifts"
      : role === "HR"
        ? "/hr"
        : isNew
          ? "/onboarding/worker"
          : "/feed");

  return {
    userId: user.id,
    role,
    activeOrgId,
    isNew,
    linked,
    redirectTo,
    joinMessage,
  };
}
