import { describe, it, expect } from "vitest";
import { parseLocalDateInput, shiftLabel } from "@/lib/datetime";

describe("parseLocalDateInput", () => {
  it("разбирает 'ГГГГ-ММ-ДД' как локальную полночь — год/месяц/день совпадают при чтении локальными методами", () => {
    const d = parseLocalDateInput("2027-03-12");
    expect(d).not.toBeNull();
    expect(d!.getFullYear()).toBe(2027);
    expect(d!.getMonth()).toBe(2); // 0-based: март
    expect(d!.getDate()).toBe(12);
  });

  it("не зависит от часового пояса — не сдвигается на соседние сутки", () => {
    const d = parseLocalDateInput("2026-01-01")!;
    expect(d.getDate()).toBe(1);
    expect(d.getMonth()).toBe(0);
  });

  it("пустая строка — null", () => {
    expect(parseLocalDateInput("")).toBeNull();
  });

  it("некорректный формат — null", () => {
    expect(parseLocalDateInput("12.03.2027")).toBeNull();
    expect(parseLocalDateInput("2027-3-12")).toBeNull();
    expect(parseLocalDateInput("not-a-date")).toBeNull();
  });

  it("несуществующая календарная дата — null", () => {
    expect(parseLocalDateInput("2026-02-30")).toBeNull();
  });
});

describe("shiftLabel", () => {
  const at = (y: number, m: number, d: number, h: number, min = 0) =>
    new Date(y, m - 1, d, h, min);
  const NOW = at(2026, 9, 21, 10);

  it("смену внутри одних суток пишет одной датой", () => {
    expect(shiftLabel(at(2026, 9, 23, 9), at(2026, 9, 23, 21), NOW)).toBe(
      "Ср, 23 сен, 09:00–21:00",
    );
  });

  it("смену через полночь показывает с датой окончания", () => {
    // Без даты конца смена 23 сен 09:00 → 24 сен 21:00 читалась как
    // «09:00–21:00», и ни заказчик, ни соискатель не видели её настоящей
    // длины в 36 часов.
    const label = shiftLabel(at(2026, 9, 23, 9), at(2026, 9, 24, 21));
    expect(label).toContain("23 сен");
    expect(label).toContain("24 сен");
    expect(label).toContain("09:00");
    expect(label).toContain("21:00");
  });

  it("ночную смену до утра тоже разводит по датам", () => {
    const label = shiftLabel(at(2026, 9, 23, 22), at(2026, 9, 24, 8));
    expect(label).toContain("24 сен");
  });
});
