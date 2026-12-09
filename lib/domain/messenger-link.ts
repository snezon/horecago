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
