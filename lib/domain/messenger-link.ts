import { prisma } from "@/lib/db";
import { verifyMessengerLinkToken } from "@/lib/messenger-notify";

export async function linkMessengerByToken(params: {
  token: string;
  platform: "telegram" | "max";
  externalId: string;
  username?: string | null;
}): Promise<{ ok: boolean; reason?: "invalid_token" | "user_not_found" | "already_used"; userName?: string }> {
  const userId = verifyMessengerLinkToken(params.token);
  if (!userId) return { ok: false, reason: "invalid_token" };

  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true },
  });
  if (!targetUser) return { ok: false, reason: "user_not_found" };

  const existingOwner = await prisma.user.findFirst({
    where:
      params.platform === "telegram"
        ? { telegramId: params.externalId }
        : { maxUserId: params.externalId },
    select: {
      id: true,
      email: true,
      _count: { select: { memberships: true, applications: true, shifts: true } },
    },
  });

  if (existingOwner && existingOwner.id !== targetUser.id) {
    const isEmptySynthetic =
      existingOwner.email.endsWith("@miniapp.horecago.local") &&
      existingOwner._count.memberships === 0 &&
      existingOwner._count.applications === 0 &&
      existingOwner._count.shifts === 0;

    if (!isEmptySynthetic) {
      return { ok: false, reason: "already_used" };
    }

    await prisma.user.update({
      where: { id: existingOwner.id },
      data:
        params.platform === "telegram"
          ? { telegramId: null, telegramUsername: null }
          : { maxUserId: null, maxUsername: null },
    });
  }

  await prisma.user.update({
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

  return { ok: true, userName: targetUser.name || targetUser.email };
}
