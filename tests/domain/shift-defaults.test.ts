import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

async function makeShift(data: Record<string, unknown> = {}) {
  const hr = await prisma.user.create({
    data: { email: "hotel@example.com", role: "HR" },
  });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  return prisma.shift.create({
    data: {
      hrId: hr.id,
      positionId: position.id,
      title: "Официант на банкет",
      description: "Банкет",
      payment: 4500,
      address: "Клин, отель",
      shiftStart: new Date(2026, 8, 23, 9),
      shiftEnd: new Date(2026, 8, 23, 21),
      ...data,
    },
  });
}

describe("новые поля смены", () => {
  beforeEach(resetDb);

  it("смена без указанного типа остаётся почасовой без надбавок", async () => {
    // Существующие смены не должны поменять поведение от самой миграции.
    const shift = await makeShift();
    expect(shift.kind).toBe("HOURLY");
    expect(shift.workHoursPerDay).toBeNull();
    expect(shift.paysTravel).toBe(false);
    expect(shift.providesMeal).toBe(false);
    expect(shift.providesLodging).toBe(false);
  });

  it("суточная смена хранит рабочие часы и проживание", async () => {
    const shift = await makeShift({
      kind: "DAILY",
      workHoursPerDay: 12,
      providesLodging: true,
      paysTravel: true,
      providesMeal: true,
    });
    expect(shift.kind).toBe("DAILY");
    expect(shift.workHoursPerDay).toBe(12);
    expect(shift.providesLodging).toBe(true);
  });
});
