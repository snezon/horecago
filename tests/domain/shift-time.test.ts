import { describe, it, expect } from "vitest";
import {
  buildHourlyRange,
  buildDailyRange,
  workHours,
  hourlyRate,
} from "@/lib/domain/shift-time";

describe("buildHourlyRange", () => {
  it("собирает смену внутри одних суток", () => {
    const r = buildHourlyRange("2026-09-23", "09:00", "21:00");
    expect(r.crossesMidnight).toBe(false);
    expect(r.shiftStart.getDate()).toBe(23);
    expect(r.shiftEnd.getDate()).toBe(23);
    expect(r.shiftEnd.getHours()).toBe(21);
  });

  it("окончание раньше начала переносит конец на следующие сутки", () => {
    const r = buildHourlyRange("2026-09-23", "22:00", "08:00");
    expect(r.crossesMidnight).toBe(true);
    expect(r.shiftEnd.getDate()).toBe(24);
    expect(r.shiftEnd.getHours()).toBe(8);
  });

  it("совпадение времён — это полные сутки, а не нулевая смена", () => {
    const r = buildHourlyRange("2026-09-23", "09:00", "09:00");
    expect(r.crossesMidnight).toBe(true);
    expect(r.shiftEnd.getTime() - r.shiftStart.getTime()).toBe(24 * 3600_000);
  });
});

describe("buildDailyRange", () => {
  it("конец последних суток берёт то же время, что и заезд", () => {
    const r = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(r.shiftStart.getDate()).toBe(23);
    expect(r.shiftStart.getHours()).toBe(14);
    expect(r.shiftEnd.getDate()).toBe(25);
    expect(r.shiftEnd.getHours()).toBe(14);
  });
});

describe("workHours", () => {
  it("у почасовой считает из времени", () => {
    const { shiftStart, shiftEnd } = buildHourlyRange("2026-09-23", "09:00", "21:00");
    expect(workHours("HOURLY", shiftStart, shiftEnd, null)).toBe(12);
  });

  it("у суточной берёт указанное заказчиком значение", () => {
    const { shiftStart, shiftEnd } = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(workHours("DAILY", shiftStart, shiftEnd, 12)).toBe(12);
  });

  it("у суточной без указанных часов честно молчит", () => {
    const { shiftStart, shiftEnd } = buildDailyRange("2026-09-23", "2026-09-25", "14:00");
    expect(workHours("DAILY", shiftStart, shiftEnd, null)).toBeNull();
  });
});

describe("hourlyRate", () => {
  it("делит оплату на часы и округляет до рубля", () => {
    expect(hourlyRate(4500, 12)).toBe(375);
  });

  it("без часов и при нуле не показывает ничего вместо бесконечности", () => {
    expect(hourlyRate(4500, null)).toBeNull();
    expect(hourlyRate(4500, 0)).toBeNull();
  });
});
