import { describe, it, expect } from "vitest";
import {
  groupShiftsByDay,
  dayLabel,
  urgency,
  isBurned,
} from "@/lib/domain/feed-days";

const NOW = new Date(2026, 8, 21, 10, 0); // пн, 21 сентября, 10:00

function shift(y: number, m: number, d: number, h: number, endH = h + 8) {
  return { shiftStart: new Date(y, m - 1, d, h), shiftEnd: new Date(y, m - 1, d, endH) };
}

describe("dayLabel", () => {
  it("ближайшие три дня называет словами", () => {
    expect(dayLabel(new Date(2026, 8, 21, 18), NOW)).toBe("Сегодня");
    expect(dayLabel(new Date(2026, 8, 22, 9), NOW)).toBe("Завтра");
    expect(dayLabel(new Date(2026, 8, 23, 9), NOW)).toBe("Послезавтра");
  });

  it("дальше показывает дату", () => {
    expect(dayLabel(new Date(2026, 8, 25, 9), NOW)).toContain("25 сен");
  });
});

describe("groupShiftsByDay", () => {
  it("режет ленту по календарным дням и сохраняет порядок дней", () => {
    const groups = groupShiftsByDay(
      [shift(2026, 9, 23, 9), shift(2026, 9, 21, 18), shift(2026, 9, 22, 9)],
      NOW,
    );
    expect(groups.map((g) => g.label)).toEqual(["Сегодня", "Завтра", "Послезавтра"]);
  });

  it("внутри дня сортирует по времени начала", () => {
    const groups = groupShiftsByDay(
      [shift(2026, 9, 21, 20), shift(2026, 9, 21, 14)],
      NOW,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.shifts.map((s) => s.shiftStart.getHours())).toEqual([14, 20]);
  });

  it("пустых групп не создаёт", () => {
    // Дни без смен в ленте не нужны — они только растягивают экран.
    const groups = groupShiftsByDay([shift(2026, 9, 25, 9)], NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.label).toContain("25 сен");
  });

  it("из пустого списка делает пустой список", () => {
    expect(groupShiftsByDay([], NOW)).toEqual([]);
  });

  it("дальше недели в колонки не попадает — там календарь", () => {
    // Смены, расписанные на три месяца вперёд, развернули бы ленту в сотню
    // дневных колонок; дальние дни живут в календаре.
    const groups = groupShiftsByDay(
      [shift(2026, 9, 21, 18), shift(2026, 10, 20, 9), shift(2026, 12, 31, 9)],
      NOW,
    );
    expect(groups.map((g) => g.label)).toEqual(["Сегодня"]);
  });

  it("последний день недели ещё попадает в колонки", () => {
    const groups = groupShiftsByDay([shift(2026, 9, 27, 9)], NOW); // 21 сен + 6
    expect(groups[0]!.label).toContain("27 сен");
  });
});
