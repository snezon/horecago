import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { markOutcome } = await import("@/lib/domain/shift-outcome");

const SHIFT_END = new Date(2026, 8, 20, 21);
const AFTER = new Date(2026, 8, 20, 23);
const BEFORE = new Date(2026, 8, 20, 12);

async function scene(status = "HIRED") {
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
  const application = await prisma.application.create({
    data: { shiftId: shift.id, workerId: worker.id, status },
  });
  return { hr, worker, shift, application };
}

describe("markOutcome", () => {
  beforeEach(resetDb);

  it("после смены заказчик отмечает выход", async () => {
    const { hr, application } = await scene();

    expect(await markOutcome(application.id, hr.id, "SHOWED", AFTER)).toBe("OK");

    const after = await prisma.application.findUnique({ where: { id: application.id } });
    expect(after!.outcome).toBe("SHOWED");
    expect(after!.outcomeAt).not.toBeNull();
  });

  it("до окончания смены отметить нельзя", async () => {
    // Иначе исход отмечали бы заранее, и он перестал бы что-либо значить.
    const { hr, application } = await scene();
    expect(await markOutcome(application.id, hr.id, "SHOWED", BEFORE)).toBe("TOO_EARLY");
  });

  it("чужую смену отметить нельзя", async () => {
    const { application } = await scene();
    const stranger = await prisma.user.create({
      data: { email: "other@example.com", role: "HR" },
    });
    expect(await markOutcome(application.id, stranger.id, "SHOWED", AFTER)).toBe("NOT_OWNER");
  });

  it("ненанятого отметить нельзя", async () => {
    const { hr, application } = await scene("PENDING");
    expect(await markOutcome(application.id, hr.id, "SHOWED", AFTER)).toBe("NOT_HIRED");
  });

  it("исход можно поправить, пока нет ни одного отзыва", async () => {
    const { hr, application } = await scene();
    await markOutcome(application.id, hr.id, "NO_SHOW", AFTER);

    expect(await markOutcome(application.id, hr.id, "SHOWED", AFTER)).toBe("OK");
  });

  it("после первого отзыва исход заморожен", async () => {
    const { hr, worker, shift, application } = await scene();
    await markOutcome(application.id, hr.id, "SHOWED", AFTER);
    await prisma.review.create({
      data: {
        shiftId: shift.id, authorId: worker.id, subjectId: hr.id,
        authorRole: "WORKER", rating: 5,
      },
    });

    expect(await markOutcome(application.id, hr.id, "NO_SHOW", AFTER)).toBe("FROZEN");
  });
});
