import type { Review } from "@prisma/client";
import { prisma } from "@/lib/db";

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

function blindOver(shiftEnd: Date, now: Date): boolean {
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
): Promise<LeaveResult> {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return "BAD_RATING";

  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: { applications: { where: { status: "HIRED" } } },
  });
  if (!shift) return "NOT_FOUND";

  let isEmployer = shift.hrId === authorId;
  if (!isEmployer && shift.orgId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: authorId, orgId: shift.orgId } },
      select: { role: true },
    });
    isEmployer = Boolean(member);
  }
  const application = isEmployer
    ? shift.applications[0]
    : shift.applications.find((a) => a.workerId === authorId);
  if (!application) return "NOT_PARTICIPANT";

  if (!application.outcome) return "NOT_FINISHED";
  if (application.outcome === "NO_SHOW") return "NO_SHOW";

  if (now.getTime() - shift.shiftEnd.getTime() > REVIEW_WINDOW_DAYS * DAY_MS) {
    return "TOO_LATE";
  }

  const already = await prisma.review.findUnique({
    where: {
      shiftId_authorId_subjectId: {
        shiftId,
        authorId,
        subjectId: isEmployer ? application.workerId : shift.hrId,
      },
    },
  });
  if (already) return "DUPLICATE";

  const subjectId = isEmployer ? application.workerId : shift.hrId;
  const publishNow = blindOver(shift.shiftEnd, now);

  await prisma.review.create({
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

  // Обе стороны высказались — прятать больше нечего.
  const count = await prisma.review.count({ where: { shiftId } });
  if (count >= 2) {
    await prisma.review.updateMany({
      where: { shiftId, publishedAt: null },
      data: { publishedAt: now },
    });
  }

  return "OK";
}

/**
 * Раскрывает отзывы, пролежавшие в слепоте дольше срока. Без этого молчание
 * одной стороны навсегда прятало бы отзыв другой.
 */
export async function publishDueReviews(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - BLIND_DAYS * DAY_MS);
  const due = await prisma.review.findMany({
    where: { publishedAt: null, shift: { shiftEnd: { lte: cutoff } } },
    select: { id: true },
  });
  if (due.length === 0) return 0;

  await prisma.review.updateMany({
    where: { id: { in: due.map((r) => r.id) } },
    data: { publishedAt: now },
  });
  return due.length;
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
