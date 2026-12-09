import type { Review } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/domain/permissions";

export const REVIEW_WINDOW_DAYS = 30;
export const BLIND_DAYS = 7;

const DAY_MS = 86_400_000;

export type LeaveResult =
  | "OK"
  | "NOT_FOUND"
  | "NOT_PARTICIPANT"
  | "NOT_FINISHED"
  | "NO_SHOW"
  | "TOO_LATE"
  | "BAD_RATING"
  | "DUPLICATE";

export function blindOver(shiftEnd: Date, now: Date): boolean {
  return now.getTime() - shiftEnd.getTime() >= BLIND_DAYS * DAY_MS;
}

/**
 * Приём отзыва.
 *
 * Слепота: отзыв ложится неопубликованным и раскрывается, только когда
 * написали обе стороны. Без этого увидевший двойку ставит двойку в ответ, и
 * рейтинги портятся с обеих сторон. Если срок слепоты уже истёк, прятать
 * отзыв не от кого — публикуем сразу.
 */
export async function leaveReview(
  shiftId: string,
  authorId: string,
  rating: number,
  text: string | null,
  now: Date = new Date(),
  targetWorkerId?: string,
): Promise<LeaveResult> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return "BAD_RATING";

  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: {
      department: { select: { name: true } },
      applications: { where: { status: "HIRED" } },
    },
  });
  if (!shift) return "NOT_FOUND";

  let isEmployer = false;
  if (shift.orgId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: authorId, orgId: shift.orgId } },
      include: { org: { select: { type: true } } },
    });
    const deptAllowed =
      !member ||
      member.role !== "SUPERVISOR" ||
      hasPermission(member, "AGENCIES") ||
      !member.department ||
      member.department.trim().toLowerCase() === (shift.department?.name ?? "").trim().toLowerCase();
    isEmployer = Boolean(
      member &&
        member.org.type === "CLIENT" &&
        deptAllowed &&
        (member.role === "OWNER" ||
          member.role === "ADMIN" ||
          member.role === "SUPERVISOR" ||
          hasPermission(member, "CHECKIN") ||
          hasPermission(member, "AGENCIES")),
    );
  } else {
    isEmployer = shift.hrId === authorId;
  }
  const application = isEmployer
    ? targetWorkerId
      ? shift.applications.find((a) => a.workerId === targetWorkerId)
      : shift.applications[0]
    : shift.applications.find((a) => a.workerId === authorId);
  if (!application) return "NOT_PARTICIPANT";

  if (now.getTime() < shift.shiftEnd.getTime()) return "NOT_FINISHED";
  if (!application.outcome) return "NOT_FINISHED";
  if (application.outcome === "NO_SHOW") return "NO_SHOW";

  if (now.getTime() - shift.shiftEnd.getTime() > REVIEW_WINDOW_DAYS * DAY_MS) {
    return "TOO_LATE";
  }

  const subjectId = isEmployer ? application.workerId : shift.hrId;
  // FIN-3: запрещаем оставлять отзыв самому себе
  if (authorId === subjectId) return "NOT_PARTICIPANT";
  const workerId = application.workerId;
  const publishNow = blindOver(shift.shiftEnd, now);

  return prisma.$transaction(async (tx) => {
    // Защита от дублей: один отзыв от отеля на (shiftId, workerId) (даже если разные HR)
    const already = isEmployer
      ? await tx.review.findFirst({
          where: { shiftId, authorRole: "HR", subjectId },
          select: { id: true },
        })
      : await tx.review.findUnique({
          where: {
            shiftId_authorId_subjectId: {
              shiftId,
              authorId,
              subjectId,
            },
          },
          select: { id: true },
        });
    if (already) return "DUPLICATE";

    await tx.review.create({
      data: {
        shiftId,
        authorId,
        subjectId,
        authorRole: isEmployer ? "HR" : "WORKER",
        rating,
        text: text?.trim() || null,
        publishedAt: publishNow ? now : null,
      },
    });

    // Попарная слепота для смен с headcount > 1: раскрываем отзывы по паре (отель ↔ конкретный работник),
    // когда обе стороны по этому работнику высказались.
    const pairReviews = await tx.review.findMany({
      where: {
        shiftId,
        OR: [
          { authorRole: "WORKER", authorId: workerId },
          { authorRole: "HR", subjectId: workerId },
        ],
      },
      select: { id: true, authorRole: true },
    });
    const hasWorkerSide = pairReviews.some((r) => r.authorRole === "WORKER");
    const hasHrSide = pairReviews.some((r) => r.authorRole === "HR");
    if (hasWorkerSide && hasHrSide) {
      await tx.review.updateMany({
        where: { id: { in: pairReviews.map((r) => r.id) }, publishedAt: null },
        data: { publishedAt: now },
      });
    }

    return "OK";
  });
}

/**
 * Раскрывает отзывы, пролежавшие в слепоте дольше срока. Без этого молчание
 * одной стороны навсегда прятало бы отзыв другой.
 */
export async function publishDueReviews(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - BLIND_DAYS * DAY_MS);
  // Один атомарный updateMany без промежуточного IN (...) — не упирается в лимит SQLite (>999)
  // и не перезатирает publishedAt у отзывов, раскрытых конкурентно в leaveReview.
  const updated = await prisma.review.updateMany({
    where: { publishedAt: null, shift: { shiftEnd: { lte: cutoff } } },
    data: { publishedAt: now },
  });
  return updated.count;
}

export type VisibleReview = Review & {
  shift: { title: string; shiftStart: Date };
};

/** Только опубликованные: неопубликованные не видны никому, кроме автора. */
export async function visibleReviewsFor(
  subjectId: string,
): Promise<VisibleReview[]> {
  return prisma.review.findMany({
    where: { subjectId, publishedAt: { not: null } },
    orderBy: { publishedAt: "desc" },
    include: { shift: { select: { title: true, shiftStart: true } } },
  });
}
