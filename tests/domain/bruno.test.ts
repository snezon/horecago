import { describe, it, expect } from "vitest";
import { detectShiftAnomalies, formatMinutesHm } from "@/lib/domain/bruno";

describe("bruno anomaly detection", () => {
  it("ловит 1-минутную фиктивную смену (21:03 → 21:04)", () => {
    const res = detectShiftAnomalies({ actualMinutes: 1 });
    expect(res.map((a) => a.code)).toContain("TOO_SHORT");
  });

  it("ловит забытый чекаут >16 часов (24:03) даже без замечаний Bruno", () => {
    const res = detectShiftAnomalies({ actualMinutes: 24 * 60 + 3, remarks: null });
    expect(res.map((a) => a.code)).toContain("EXTREME_DURATION");
  });

  it("ловит принудительное завершение и разные точки старта/финиша (21:31)", () => {
    const res = detectShiftAnomalies({
      actualMinutes: 21 * 60 + 31,
      remarks: "Завершена принудительно",
      startLocation: "Ресторан - Бар Библиотека",
      endLocation: "Ресторан",
    });
    const codes = res.map((a) => a.code);
    expect(codes).toContain("FORCED_CLOSE");
    expect(codes).toContain("EXTREME_DURATION");
    expect(codes).toContain("LOCATION_MISMATCH");
  });

  it("ловит превышение плановой смены более чем на 2 часа", () => {
    const res = detectShiftAnomalies({
      actualMinutes: 14 * 60,
      plannedMinutes: 10 * 60,
    });
    expect(res.map((a) => a.code)).toContain("OVER_PLANNED");
  });

  it("не ругается на нормальную 10-часовую смену", () => {
    const res = detectShiftAnomalies({
      actualMinutes: 10 * 60,
      plannedMinutes: 10 * 60,
      startLocation: "Ресторан - Бар Библиотека",
      endLocation: "Ресторан - Бар Библиотека",
    });
    expect(res).toEqual([]);
    expect(formatMinutesHm(600)).toBe("10:00");
  });
});
