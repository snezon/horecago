import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { isSyntheticEmail } from "@/lib/format";

const LINK_TOKEN_TTL_MS = 15 * 60_000;
const REUSE_WINDOW_MS = 2 * 60_000;

/**
 * Выдаёт одноразовый 15-минутный токен привязки для конкретной платформы (`telegram` | `max`).
 * Запрещает выдачу токена для неподтверждённого реального email (защита от pre-takeover C-1).
 */
export async function issueMessengerLinkToken(
  userId: string,
  platform: "telegram" | "max",
): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerifiedAt: true },
  });
  if (!user) return null;
  if (!user.emailVerifiedAt && !isSyntheticEmail(user.email)) {
    return null;
  }

  const now = new Date();
  const existing = await prisma.messengerLinkToken.findFirst({
    where: {
      userId,
      platform,
      used: false,
      expiresAt: { gt: new Date(now.getTime() + LINK_TOKEN_TTL_MS - REUSE_WINDOW_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { token: true },
  });
  if (existing) return existing.token;

  const token = randomBytes(16).toString("hex");
  await prisma.messengerLinkToken.create({
    data: {
      token,
      userId,
      platform,
      expiresAt: new Date(now.getTime() + LINK_TOKEN_TTL_MS),
    },
  });
  return token;
}

/** Явная отвязка Telegram или MAX от аккаунта пользователя (H-5). */
export async function unlinkMessenger(
  userId: string,
  platform: "telegram" | "max",
): Promise<void> {
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data:
        platform === "telegram"
          ? { telegramId: null, telegramUsername: null }
          : { maxUserId: null, maxUsername: null },
    }),
    prisma.messengerLinkToken.deleteMany({
      where: { userId, platform },
    }),
  ]);
}

export async function linkMessengerByToken(params: {
  token: string;
  platform: "telegram" | "max";
  externalId: string;
  username?: string | null;
}): Promise<{
  ok: boolean;
  reason?: "invalid_token" | "user_not_found" | "already_used" | "already_linked";
  userName?: string;
}> {
  const cleanToken = params.token.trim();
  if (!cleanToken) return { ok: false, reason: "invalid_token" };

  const now = new Date();
  // Атомарно гасим одноразовый токен, проверяя совпадение платформы и срок действия
  const claimed = await prisma.messengerLinkToken.updateMany({
    where: {
      token: cleanToken,
      platform: params.platform,
      used: false,
      expiresAt: { gt: now },
    },
    data: { used: true },
  });
  if (claimed.count !== 1) {
    return { ok: false, reason: "invalid_token" };
  }

  const tokenRow = await prisma.messengerLinkToken.findUnique({
    where: { token: cleanToken },
    select: { userId: true },
  });
  if (!tokenRow) return { ok: false, reason: "invalid_token" };

  const targetUser = await prisma.user.findUnique({
    where: { id: tokenRow.userId },
    select: { id: true, name: true, email: true, emailVerifiedAt: true, telegramId: true, maxUserId: true },
  });
  if (!targetUser) return { ok: false, reason: "user_not_found" };

  // Запрещаем привязку TG/MAX к неподтверждённому реальному email (C-1)
  if (!targetUser.emailVerifiedAt && !isSyntheticEmail(targetUser.email)) {
    return { ok: false, reason: "invalid_token" };
  }

  // Запрещаем перезаписывать уже привязанный мессенджер без явной отвязки
  if (
    params.platform === "telegram" &&
    targetUser.telegramId &&
    targetUser.telegramId !== params.externalId
  ) {
    return { ok: false, reason: "already_linked" };
  }
  if (
    params.platform === "max" &&
    targetUser.maxUserId &&
    targetUser.maxUserId !== params.externalId
  ) {
    return { ok: false, reason: "already_linked" };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existingOwner = await tx.user.findFirst({
        where:
          params.platform === "telegram"
            ? { telegramId: params.externalId }
            : { maxUserId: params.externalId },
        select: {
          id: true,
          email: true,
          workerProfile: {
            select: {
              inn: true,
              passportNumber: true,
              medBookNumber: true,
              photoUrl: true,
              _count: { select: { documents: true, skills: true } },
            },
          },
          _count: {
            select: {
              memberships: true,
              applications: true,
              shifts: true,
              representations: true,
              clearances: true,
            },
          },
        },
      });

      if (existingOwner && existingOwner.id !== targetUser.id) {
        const wp = existingOwner.workerProfile;
        const hasProfileData = Boolean(
          wp &&
            (wp.inn ||
              wp.passportNumber ||
              wp.medBookNumber ||
              wp.photoUrl ||
              wp._count.documents > 0 ||
              wp._count.skills > 0),
        );
        const isEmptySynthetic =
          existingOwner.email.endsWith("@miniapp.horecago.local") &&
          !hasProfileData &&
          existingOwner._count.memberships === 0 &&
          existingOwner._count.applications === 0 &&
          existingOwner._count.shifts === 0 &&
          existingOwner._count.representations === 0 &&
          existingOwner._count.clearances === 0;

        if (!isEmptySynthetic) {
          return { ok: false as const, reason: "already_used" as const };
        }

        await tx.user.update({
          where: { id: existingOwner.id },
          data:
            params.platform === "telegram"
              ? { telegramId: null, telegramUsername: null }
              : { maxUserId: null, maxUsername: null },
        });
      }

      await tx.user.update({
        where: { id: targetUser.id },
        data:
          params.platform === "telegram"
            ? {
                telegramId: params.externalId,
                ...(params.username ? { telegramUsername: params.username } : {}),
              }
            : {
                maxUserId: params.externalId,
                ...(params.username ? { maxUsername: params.username } : {}),
              },
      });

      return { ok: true as const, userName: targetUser.name || targetUser.email };
    });

    return result;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2002") {
      return { ok: false, reason: "already_used" };
    }
    throw err;
  }
}
