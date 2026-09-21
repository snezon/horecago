import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

async function scene() {
  const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
  const worker = await prisma.user.create({ data: { email: "w@example.com", role: "WORKER" } });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  const shift = await prisma.shift.create({
    data: {
      hrId: hr.id, positionId: position.id, title: "Банкет",
      description: "Банкет", payment: 4500, address: "Клин",
      shiftStart: new Date(2026, 8, 20, 9), shiftEnd: new Date(2026, 8, 20, 21),
    },
  });
  const application = await prisma.application.create({
    data: { shiftId: shift.id, workerId: worker.id, status: "HIRED" },
  });
  return { hr, worker, shift, application };
}

describe("данные отзывов", () => {
  beforeEach(resetDb);

  it("исход отклика по умолчанию не отмечен", async () => {
    const { application } = await scene();
    expect(application.outcome).toBeNull();
    expect(application.outcomeAt).toBeNull();
  });

  it("отзыв заводится неопубликованным", async () => {
    const { hr, worker, shift } = await scene();
    const review = await prisma.review.create({
      data: {
        shiftId: shift.id, authorId: hr.id, subjectId: worker.id,
        authorRole: "HR", rating: 5,
      },
    });
    expect(review.publishedAt).toBeNull();
  });

  it("на одну смену один автор пишет только один раз", async () => {
    const { hr, worker, shift } = await scene();
    const data = {
      shiftId: shift.id, authorId: hr.id, subjectId: worker.id,
      authorRole: "HR", rating: 5,
    };
    await prisma.review.create({ data });
    await expect(prisma.review.create({ data })).rejects.toThrow();
  });
});
