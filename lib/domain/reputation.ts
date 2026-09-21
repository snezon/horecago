import { prisma } from "@/lib/db";
import { computeRating } from "@/lib/domain/rating";

export interface Reputation {
  rating: number;
  reviewCount: number;
  shiftsDone: number;
  noShows: number;
}

/** Полная сводка по человеку — для его страницы. */
export async function reputationFor(userId: string): Promise<Reputation> {
  const [stats, shiftsDone, noShows] = await Promise.all([
    prisma.review.aggregate({
      where: { subjectId: userId, publishedAt: { not: null } },
      _sum: { rating: true },
      _count: { _all: true },
    }),
    prisma.application.count({ where: { workerId: userId, outcome: "SHOWED" } }),
    prisma.application.count({ where: { workerId: userId, outcome: "NO_SHOW" } }),
  ]);

  const sum = stats._sum.rating ?? 0;
  const count = stats._count._all;

  return {
    rating: computeRating(sum, count, noShows),
    reviewCount: count,
    shiftsDone,
    noShows,
  };
}

/**
 * Рейтинги пачкой. В подборе работников полсотни строк, и запрос на строку
 * превратил бы страницу в полсотни запросов.
 */
export async function ratingsFor(
  userIds: string[],
): Promise<Map<string, { rating: number; reviewCount: number }>> {
  const result = new Map<string, { rating: number; reviewCount: number }>();
  for (const id of userIds) {
    result.set(id, { rating: computeRating(0, 0), reviewCount: 0 });
  }
  if (userIds.length === 0) return result;

  const [grouped, noShowRows] = await Promise.all([
    prisma.review.groupBy({
      by: ["subjectId"],
      where: { subjectId: { in: userIds }, publishedAt: { not: null } },
      _sum: { rating: true },
      _count: { _all: true },
    }),
    // Невыходы входят в рейтинг как единицы, поэтому нужны той же пачкой.
    prisma.application.groupBy({
      by: ["workerId"],
      where: { workerId: { in: userIds }, outcome: "NO_SHOW" },
      _count: { _all: true },
    }),
  ]);

  const noShows = new Map(noShowRows.map((r) => [r.workerId, r._count._all]));

  for (const id of userIds) {
    const row = grouped.find((g) => g.subjectId === id);
    const count = row?._count._all ?? 0;
    result.set(id, {
      rating: computeRating(row?._sum.rating ?? 0, count, noShows.get(id) ?? 0),
      reviewCount: count,
    });
  }
  return result;
}
