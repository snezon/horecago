import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { reputationFor, ratingsFor } from "@/lib/domain/reputation";

async function worker(email: string) {
  return prisma.user.create({ data: { email, role: "WORKER" } });
}

async function shiftWith(hrId: string, positionId: number, title: string) {
  return prisma.shift.create({
    data: {
      hrId, positionId, title, description: "д", payment: 4000, address: "Клин",
      shiftStart: new Date(2026, 8, 20, 9), shiftEnd: new Date(2026, 8, 20, 21),
    },
  });
}

describe("reputationFor", () => {
  beforeEach(resetDb);

  it("у новичка пятёрка и ноль отзывов", async () => {
    const w = await worker("new@example.com");
    const r = await reputationFor(w.id);
    expect(r.rating).toBe(5);
    expect(r.reviewCount).toBe(0);
    expect(r.shiftsDone).toBe(0);
  });

  it("считает только опубликованные отзывы", async () => {
    // Иначе слепота протекала бы через цифру рейтинга.
    const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
    const w = await worker("w@example.com");
    const position = await prisma.position.create({ data: { name: "Официант" } });
    const s1 = await shiftWith(hr.id, position.id, "первая");
    const s2 = await shiftWith(hr.id, position.id, "вторая");
    await prisma.review.create({
      data: { shiftId: s1.id, authorId: hr.id, subjectId: w.id, authorRole: "HR", rating: 2, publishedAt: new Date() },
    });
    await prisma.review.create({
      data: { shiftId: s2.id, authorId: hr.id, subjectId: w.id, authorRole: "HR", rating: 1 },
    });

    const r = await reputationFor(w.id);

    expect(r.reviewCount).toBe(1);
    expect(r.rating).toBeCloseTo(4.25, 2);
  });

  it("невыход опускает рейтинг и остаётся отдельным числом", async () => {
    const hr = await prisma.user.create({ data: { email: "hr2@example.com", role: "HR" } });
    const w = await worker("w2@example.com");
    const position = await prisma.position.create({ data: { name: "Бармен" } });
    const s1 = await shiftWith(hr.id, position.id, "вышел");
    const s2 = await shiftWith(hr.id, position.id, "не вышел");
    await prisma.application.create({
      data: { shiftId: s1.id, workerId: w.id, status: "HIRED", outcome: "SHOWED" },
    });
    await prisma.application.create({
      data: { shiftId: s2.id, workerId: w.id, status: "HIRED", outcome: "NO_SHOW" },
    });

    const r = await reputationFor(w.id);

    expect(r.shiftsDone).toBe(1);
    expect(r.noShows).toBe(1);
    expect(r.rating).toBe(4);
  });
});

describe("ratingsFor", () => {
  beforeEach(resetDb);

  it("отдаёт рейтинги списком одним запросом", async () => {
    const hr = await prisma.user.create({ data: { email: "hr3@example.com", role: "HR" } });
    const a = await worker("a@example.com");
    const b = await worker("b@example.com");
    const position = await prisma.position.create({ data: { name: "Повар" } });
    const s = await shiftWith(hr.id, position.id, "смена");
    await prisma.review.create({
      data: { shiftId: s.id, authorId: hr.id, subjectId: a.id, authorRole: "HR", rating: 3, publishedAt: new Date() },
    });

    const map = await ratingsFor([a.id, b.id]);

    expect(map.get(a.id)!.reviewCount).toBe(1);
    expect(map.get(b.id)!.rating).toBe(5);
  });

  it("невыходы учитываются и в списочном рейтинге", async () => {
    const hr = await prisma.user.create({ data: { email: "hr4@example.com", role: "HR" } });
    const a = await worker("na@example.com");
    const position = await prisma.position.create({ data: { name: "Хостес" } });
    const s = await shiftWith(hr.id, position.id, "смена");
    await prisma.application.create({
      data: { shiftId: s.id, workerId: a.id, status: "HIRED", outcome: "NO_SHOW" },
    });

    const map = await ratingsFor([a.id]);

    expect(map.get(a.id)!.rating).toBe(4);
  });
});
