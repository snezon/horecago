import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { commitmentsFor } from "@/lib/domain/commitments";

const NOW = new Date(2026, 8, 21, 10, 0);

async function scene() {
  const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
  const worker = await prisma.user.create({ data: { email: "w@example.com", role: "WORKER" } });
  const position = await prisma.position.create({ data: { name: "Бармен" } });
  return { hr, worker, position };
}

async function hiredShift(
  hrId: string,
  positionId: number,
  workerId: string,
  start: Date,
  hours = 8,
  status = "HIRED",
) {
  const shift = await prisma.shift.create({
    data: {
      hrId, positionId, title: "Смена", description: "д", payment: 4000,
      address: "Клин", shiftStart: start,
      shiftEnd: new Date(start.getTime() + hours * 3600_000),
    },
  });
  await prisma.application.create({
    data: { shiftId: shift.id, workerId, status },
  });
  return shift;
}

describe("commitmentsFor", () => {
  beforeEach(resetDb);

  it("показывает будущие смены, на которые человек нанят", async () => {
    const { hr, worker, position } = await scene();
    await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 24, 9));

    const map = await commitmentsFor([worker.id], NOW);

    expect(map.get(worker.id)).toHaveLength(1);
  });

  it("прошедшие смены не показывает", async () => {
    // Занятость — про то, что впереди; вчерашнее заказчику не мешает.
    const { hr, worker, position } = await scene();
    await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 19, 9));

    const map = await commitmentsFor([worker.id], NOW);

    expect(map.get(worker.id)).toEqual([]);
  });

  it("неподтверждённые отклики занятостью не считает", async () => {
    const { hr, worker, position } = await scene();
    await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 24, 9), 8, "PENDING");

    const map = await commitmentsFor([worker.id], NOW);

    expect(map.get(worker.id)).toEqual([]);
  });

  it("текущую смену из списка исключает", async () => {
    const { hr, worker, position } = await scene();
    const current = await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 24, 9));

    const map = await commitmentsFor([worker.id], NOW, current.id);

    expect(map.get(worker.id)).toEqual([]);
  });

  it("сортирует по времени начала и называет позицию", async () => {
    const { hr, worker, position } = await scene();
    await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 26, 9));
    await hiredShift(hr.id, position.id, worker.id, new Date(2026, 8, 24, 9));

    const list = (await commitmentsFor([worker.id], NOW)).get(worker.id)!;

    expect(list[0]!.shiftStart.getDate()).toBe(24);
    expect(list[0]!.positionName).toBe("Бармен");
  });

  it("для пустого списка ходит в базу вхолостую и отдаёт пустую карту", async () => {
    expect((await commitmentsFor([], NOW)).size).toBe(0);
  });
});
