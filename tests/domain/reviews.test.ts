import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { leaveReview, publishDueReviews, visibleReviewsFor } = await import(
  "@/lib/domain/reviews"
);

const SHIFT_END = new Date(2026, 8, 20, 21);
const AFTER = new Date(2026, 8, 20, 23);

async function scene(outcome: string | null = "SHOWED") {
  const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
  const worker = await prisma.user.create({ data: { email: "w@example.com", role: "WORKER" } });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  const shift = await prisma.shift.create({
    data: {
      hrId: hr.id, positionId: position.id, title: "Банкет",
      description: "Банкет", payment: 4500, address: "Клин",
      shiftStart: new Date(2026, 8, 20, 9), shiftEnd: SHIFT_END,
    },
  });
  await prisma.application.create({
    data: {
      shiftId: shift.id, workerId: worker.id, status: "HIRED",
      outcome, outcomeAt: outcome ? AFTER : null,
    },
  });
  return { hr, worker, shift };
}

describe("leaveReview", () => {
  beforeEach(resetDb);

  it("первый отзыв ложится неопубликованным", async () => {
    // Слепота: пока вторая сторона не написала, отзыв никому не виден.
    const { hr, worker, shift } = await scene();

    expect(await leaveReview(shift.id, hr.id, 5, "Молодец", AFTER)).toBe("OK");

    const review = await prisma.review.findFirst();
    expect(review!.publishedAt).toBeNull();
    expect(review!.subjectId).toBe(worker.id);
    expect(await visibleReviewsFor(worker.id)).toHaveLength(0);
  });

  it("второй отзыв раскрывает оба", async () => {
    const { hr, worker, shift } = await scene();
    await leaveReview(shift.id, hr.id, 5, null, AFTER);

    await leaveReview(shift.id, worker.id, 4, "Нормально", AFTER);

    expect(await visibleReviewsFor(worker.id)).toHaveLength(1);
    expect(await visibleReviewsFor(hr.id)).toHaveLength(1);
  });

  it("работник оценивает заказчика, а не смену", async () => {
    const { hr, worker, shift } = await scene();
    await leaveReview(shift.id, worker.id, 4, null, AFTER);
    const review = await prisma.review.findFirst();
    expect(review!.subjectId).toBe(hr.id);
    expect(review!.authorRole).toBe("WORKER");
  });

  it("после невыхода отзыв не принимается ни с одной стороны", async () => {
    const { hr, worker, shift } = await scene("NO_SHOW");
    expect(await leaveReview(shift.id, hr.id, 1, null, AFTER)).toBe("NO_SHOW");
    expect(await leaveReview(shift.id, worker.id, 1, null, AFTER)).toBe("NO_SHOW");
  });

  it("без отметки исхода отзыв не принимается", async () => {
    const { hr, shift } = await scene(null);
    expect(await leaveReview(shift.id, hr.id, 5, null, AFTER)).toBe("NOT_FINISHED");
  });

  it("посторонний оставить отзыв не может", async () => {
    const { shift } = await scene();
    const stranger = await prisma.user.create({
      data: { email: "s@example.com", role: "WORKER" },
    });
    expect(await leaveReview(shift.id, stranger.id, 5, null, AFTER)).toBe("NOT_PARTICIPANT");
  });

  it("оценка вне 1..5 не принимается", async () => {
    const { hr, shift } = await scene();
    expect(await leaveReview(shift.id, hr.id, 0, null, AFTER)).toBe("BAD_RATING");
    expect(await leaveReview(shift.id, hr.id, 6, null, AFTER)).toBe("BAD_RATING");
  });

  it("дважды на одну смену не напишешь", async () => {
    const { hr, shift } = await scene();
    await leaveReview(shift.id, hr.id, 5, null, AFTER);
    expect(await leaveReview(shift.id, hr.id, 4, null, AFTER)).toBe("DUPLICATE");
  });

  it("через 30 дней окно закрыто", async () => {
    const { hr, shift } = await scene();
    const late = new Date(SHIFT_END.getTime() + 31 * 86_400_000);
    expect(await leaveReview(shift.id, hr.id, 5, null, late)).toBe("TOO_LATE");
  });

  it("отзыв после семи дней публикуется сразу", async () => {
    // Срок слепоты истёк — прятать его не от кого.
    const { hr, worker, shift } = await scene();
    const late = new Date(SHIFT_END.getTime() + 8 * 86_400_000);

    await leaveReview(shift.id, hr.id, 5, null, late);

    expect(await visibleReviewsFor(worker.id)).toHaveLength(1);
  });
});

describe("publishDueReviews", () => {
  beforeEach(resetDb);

  it("одинокий отзыв раскрывается через семь дней", async () => {
    const { hr, worker, shift } = await scene();
    await leaveReview(shift.id, hr.id, 5, null, AFTER);
    expect(await visibleReviewsFor(worker.id)).toHaveLength(0);

    const published = await publishDueReviews(
      new Date(SHIFT_END.getTime() + 8 * 86_400_000),
    );

    expect(published).toBe(1);
    expect(await visibleReviewsFor(worker.id)).toHaveLength(1);
  });

  it("до срока ничего не раскрывает", async () => {
    const { hr, shift } = await scene();
    await leaveReview(shift.id, hr.id, 5, null, AFTER);

    expect(
      await publishDueReviews(new Date(SHIFT_END.getTime() + 2 * 86_400_000)),
    ).toBe(0);
  });
});
