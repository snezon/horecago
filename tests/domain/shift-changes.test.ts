import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { describeShiftChanges, notifyHiredAboutChanges } = await import(
  "@/lib/domain/shift-changes"
);

const base = {
  title: "Официант на банкет",
  shiftStart: new Date(2026, 8, 23, 9),
  shiftEnd: new Date(2026, 8, 23, 21),
  address: "Клин, отель",
  payment: 4500,
  kind: "HOURLY",
  workHoursPerDay: null,
};

describe("describeShiftChanges", () => {
  it("замечает сдвиг времени", () => {
    const changes = describeShiftChanges(base, {
      ...base,
      shiftStart: new Date(2026, 8, 23, 12),
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toContain("Время");
  });

  it("замечает смену адреса и оплаты", () => {
    const changes = describeShiftChanges(base, {
      ...base,
      address: "Клин, другой корпус",
      payment: 5000,
    });
    expect(changes).toHaveLength(2);
  });

  it("правку заголовка изменением не считает", () => {
    // Нанятого касается только то, что меняет его работу и деньги.
    expect(describeShiftChanges(base, { ...base, title: "Официант" })).toEqual([]);
  });
});

describe("notifyHiredAboutChanges", () => {
  beforeEach(resetDb);

  it("пишет только нанятым, а не всем откликнувшимся", async () => {
    const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
    const hired = await prisma.user.create({ data: { email: "hired@example.com", role: "WORKER" } });
    const pending = await prisma.user.create({ data: { email: "pending@example.com", role: "WORKER" } });
    const position = await prisma.position.create({ data: { name: "Официант" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id, positionId: position.id, title: base.title,
        description: "Банкет", payment: base.payment, address: base.address,
        shiftStart: base.shiftStart, shiftEnd: base.shiftEnd,
      },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: hired.id, status: "HIRED" },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: pending.id, status: "PENDING" },
    });

    const sent = await notifyHiredAboutChanges(shift.id, ["Время: было 09:00, стало 12:00"]);

    expect(sent).toBe(1);
    expect(await prisma.notification.count({ where: { userId: hired.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: pending.id } })).toBe(0);
  });

  it("без изменений никого не трогает", async () => {
    const sent = await notifyHiredAboutChanges("любой", []);
    expect(sent).toBe(0);
  });
});
