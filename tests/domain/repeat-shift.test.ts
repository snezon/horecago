import { describe, it, expect } from "vitest";
import { repeatDefaults } from "@/lib/domain/repeat-shift";

const shift = {
  positionId: 3,
  title: "Официант на банкет",
  description: "Банкет на 40 человек",
  payment: 4500,
  paymentNote: "+ чай",
  address: "Клин, отель",
  headcount: 2,
  kind: "HOURLY",
  workHoursPerDay: null,
  city: "Клин",
  metro: null,
  requireMedBook: true,
  requireWorkPermit: false,
  autoHire: true,
  autoHireWindowMin: 720,
  paysTravel: true,
  providesMeal: false,
  providesLodging: false,
};

describe("repeatDefaults", () => {
  it("переносит всё, кроме дат и счётчиков", () => {
    const d = repeatDefaults(shift);
    expect(d.title).toBe("Официант на банкет");
    expect(d.headcount).toBe(2);
    expect(d.requireMedBook).toBe(true);
    expect(d.autoHireWindowMin).toBe(720);
    expect(d.paysTravel).toBe(true);
  });

  it("даты не переносит — их заказчик выбирает заново", () => {
    const d = repeatDefaults({
      ...shift,
      shiftStart: new Date(2026, 8, 23, 9),
      shiftEnd: new Date(2026, 8, 23, 21),
      hiredCount: 1,
      status: "CLOSED",
    } as never) as unknown as Record<string, unknown>;
    expect(d.shiftStart).toBeUndefined();
    expect(d.shiftEnd).toBeUndefined();
    expect(d.hiredCount).toBeUndefined();
    expect(d.status).toBeUndefined();
  });
});
