import { describe, it, expect } from "vitest";
import {
  parseSelectedDates,
  toggleDate,
  availableDays,
  shiftWhere,
} from "@/lib/domain/date-filter";

const NOW = new Date(2026, 8, 21, 10, 0);

function shift(y: number, m: number, d: number, h = 9) {
  return { shiftStart: new Date(y, m - 1, d, h) };
}

describe("parseSelectedDates", () => {
  it("разбирает несколько дат через запятую", () => {
    expect(parseSelectedDates("2026-09-24,2026-09-26")).toEqual([
      "2026-09-24",
      "2026-09-26",
    ]);
  });

  it("мусор отбрасывает, порядок наводит", () => {
    expect(parseSelectedDates("2026-09-26,мусор,2026-09-24")).toEqual([
      "2026-09-24",
      "2026-09-26",
    ]);
  });

  it("пусто — пустой список", () => {
    expect(parseSelectedDates(undefined)).toEqual([]);
    expect(parseSelectedDates("")).toEqual([]);
  });

  it("дубли схлопывает", () => {
    expect(parseSelectedDates("2026-09-24,2026-09-24")).toEqual(["2026-09-24"]);
  });
});

describe("toggleDate", () => {
  it("добавляет невыбранную дату", () => {
    expect(toggleDate(["2026-09-24"], "2026-09-26")).toEqual([
      "2026-09-24",
      "2026-09-26",
    ]);
  });

  it("снимает выбранную", () => {
    expect(toggleDate(["2026-09-24", "2026-09-26"], "2026-09-24")).toEqual([
      "2026-09-26",
    ]);
  });
});

describe("availableDays", () => {
  it("отдаёт только дни, в которые смены есть, с их числом", () => {
    // Пустые клетки в полосе не нужны: это список «когда работа вообще есть».
    const days = availableDays(
      [shift(2026, 9, 24), shift(2026, 9, 24, 18), shift(2026, 9, 26)],
      NOW,
    );
    expect(days.map((d) => [d.key, d.count])).toEqual([
      ["2026-09-24", 2],
      ["2026-09-26", 1],
    ]);
  });

  it("подписывает ближайшие дни словами", () => {
    const days = availableDays([shift(2026, 9, 21, 18), shift(2026, 9, 22)], NOW);
    expect(days.map((d) => d.label)).toEqual(["Сегодня", "Завтра"]);
  });
  it("идущие многодневные смены группирует в «Сегодня», а не во «Вчера»", () => {
    const days = availableDays(
      [{ shiftStart: new Date(2026, 8, 20, 9), shiftEnd: new Date(2026, 8, 23, 9), kind: "DAILY" }],
      NOW,
    );
    expect(days.map((d) => [d.key, d.label, d.count])).toEqual([
      ["2026-09-21", "Сегодня", 1],
    ]);
  });
});

describe("shiftWhere", () => {
  it("пустой фильтр ищет будущие смены и незавершённые многодневные DAILY", () => {
    const w = shiftWhere({}, NOW) as Record<string, unknown>;
    expect(w.status).toBe("OPEN");
    expect(w.visibility).toBe("PUBLIC");
    expect(w.AND).toEqual([
      {
        OR: [
          { shiftStart: { gt: NOW } },
          { kind: "DAILY", shiftEnd: { gt: NOW } },
        ],
      },
    ]);
  });

  it("ставка «от» и «до» задаёт границы оплаты", () => {
    const w = shiftWhere({ payFrom: 4000, payTo: 8000 }, NOW) as Record<string, unknown>;
    expect(w.payment).toEqual({ gte: 4000, lte: 8000 });
  });

  it("город сравнивается по ключу, а не по строке", () => {
    // SQLite не приводит кириллицу к нижнему регистру: «москва» иначе не
    // находила «Москва».
    const a = shiftWhere({ city: " Москва " }, NOW) as Record<string, unknown>;
    const b = shiftWhere({ city: "москва" }, NOW) as Record<string, unknown>;
    expect(a.cityKey).toBe("москва");
    expect(a.cityKey).toBe(b.cityKey);
  });

  it("приставка «г.» городу не мешает", () => {
    const w = shiftWhere({ city: "г. Клин" }, NOW) as Record<string, unknown>;
    expect(w.cityKey).toBe("клин");
  });

  it("выбранные даты сужают поиск по дням", () => {
    const w = shiftWhere({ dates: ["2026-09-24"] }, NOW) as { OR?: unknown[]; AND?: unknown[] };
    expect(w.AND).toBeTruthy();
  });

  it("профессия попадает в условие", () => {
    const w = shiftWhere({ positionId: 3 }, NOW) as Record<string, unknown>;
    expect(w.positionId).toBe(3);
  });
});
