import { describe, it, expect } from "vitest";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";

const hourly = {
  kind: "HOURLY",
  payment: 4500,
  shiftStart: new Date(2026, 8, 23, 9),
  shiftEnd: new Date(2026, 8, 23, 21),
  workHoursPerDay: null,
};

const daily = {
  kind: "DAILY",
  payment: 12000,
  shiftStart: new Date(2026, 8, 23, 14),
  shiftEnd: new Date(2026, 8, 25, 14),
  workHoursPerDay: 12,
};

describe("whenSummary", () => {
  it("у почасовой показывает время и длину", () => {
    const s = whenSummary(hourly);
    expect(s).toContain("09:00–21:00");
    expect(s).toContain("12 часов");
  });

  it("у суточной называет тип и рабочие часы в сутки", () => {
    const s = whenSummary(daily);
    expect(s).toContain("сутки с размещением");
    expect(s).toContain("12 ч в сутки");
  });
});

describe("paymentSummary", () => {
  it("у почасовой даёт оплату за смену и ставку в час", () => {
    const s = paymentSummary(hourly).replace(/\s/g, " ");
    expect(s).toContain("4 500 ₽ за смену");
    expect(s).toContain("375 ₽/ч");
  });

  it("у суточной трактует payment как итог за всю смену и выводит ставку в сутки и в час", () => {
    const s = paymentSummary(daily).replace(/\s/g, " ");
    expect(s).toContain("12 000 ₽ за смену");
    expect(s).toContain("6 000 ₽/сутки");
    expect(s).toContain("500 ₽/ч");
  });

  it("без рабочих часов ставку в час не выдумывает", () => {
    const s = paymentSummary({ ...daily, workHoursPerDay: null });
    expect(s).not.toContain("₽/ч");
  });
});

describe("вахта", () => {
  const rotation = {
    kind: "DAILY",
    payment: 84000,
    shiftStart: new Date(2026, 9, 1, 14),
    shiftEnd: new Date(2026, 9, 15, 14),
    workHoursPerDay: 12,
  };

  it("длинная суточная смена называется вахтой и указывает длину", () => {
    // Отдельной сущности вахта не требует: это та же смена с проживанием,
    // только длинная. Не хватало ровно слова.
    const s = whenSummary(rotation);
    expect(s).toContain("Вахта");
    expect(s).toContain("14 дней");
    expect(s).toContain("12 ч в сутки");
  });

  it("короткая суточная вахтой не называется", () => {
    const s = whenSummary({ ...rotation, shiftEnd: new Date(2026, 9, 3, 14) });
    expect(s).toContain("сутки с размещением");
    expect(s).not.toContain("Вахта");
  });

  it("оплата вахты показывает общую сумму за смену и расчёт за сутки", () => {
    const s = paymentSummary(rotation).replace(/\s/g, " ");
    expect(s).toContain("84 000 ₽ за смену");
    expect(s).toContain("6 000 ₽/сутки");
  });
});

