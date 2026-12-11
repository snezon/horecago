import { describe, it, expect } from "vitest";
import {
  WORKER_GRADES,
  parseWorkerGrade,
  gradeMeta,
  checkGradeEligibility,
} from "@/lib/domain/grades";

describe("grades domain", () => {
  it("содержит ровно 3 грейда с правильными рангами", () => {
    expect(WORKER_GRADES.map((g) => [g.value, g.label, g.rank])).toEqual([
      ["NOVICE", "Новичок", 1],
      ["EXPERIENCED", "Опытный", 2],
      ["PRO", "Профи", 3],
    ]);
  });

  it("parseWorkerGrade нормализует регистр и отбрасывает мусор", () => {
    expect(parseWorkerGrade("novice")).toBe("NOVICE");
    expect(parseWorkerGrade(" EXPERIENCED ")).toBe("EXPERIENCED");
    expect(parseWorkerGrade("PRO")).toBe("PRO");
    expect(parseWorkerGrade("SENIOR")).toBeNull();
    expect(parseWorkerGrade("")).toBeNull();
    expect(parseWorkerGrade(null)).toBeNull();
  });

  it("gradeMeta возвращает описание грейда или null", () => {
    expect(gradeMeta("PRO")?.fullLabel).toBe("Профи (опыт свыше 3 лет)");
    expect(gradeMeta("EXPERIENCED")?.experience).toBe("1–3 года");
    expect(gradeMeta("NOVICE")?.experience).toBe("до 1 года");
    expect(gradeMeta(null)).toBeNull();
  });

  it("checkGradeEligibility работает по минимальному порогу опыта", () => {
    // Профи подходит на любой грейд
    expect(checkGradeEligibility("PRO", "PRO").allowed).toBe(true);
    expect(checkGradeEligibility("EXPERIENCED", "PRO").allowed).toBe(true);
    expect(checkGradeEligibility("NOVICE", "PRO").allowed).toBe(true);

    // Опытный подходит на Новичка и Опытного, но не на Профи
    expect(checkGradeEligibility("NOVICE", "EXPERIENCED").allowed).toBe(true);
    expect(checkGradeEligibility("EXPERIENCED", "EXPERIENCED").allowed).toBe(true);
    const expToPro = checkGradeEligibility("PRO", "EXPERIENCED");
    expect(expToPro.allowed).toBe(false);
    expect(expToPro.reason).toBe("GRADE_TOO_LOW");

    // Новичок подходит только на Новичка
    expect(checkGradeEligibility("NOVICE", "NOVICE").allowed).toBe(true);
    expect(checkGradeEligibility("EXPERIENCED", "NOVICE")).toMatchObject({
      allowed: false,
      reason: "GRADE_TOO_LOW",
    });
    expect(checkGradeEligibility("PRO", "NOVICE")).toMatchObject({
      allowed: false,
      reason: "GRADE_TOO_LOW",
    });

    // Если специальность не указана у исполнителя — отклик закрыт
    expect(checkGradeEligibility("NOVICE", null)).toMatchObject({
      allowed: false,
      reason: "MISSING_SKILL",
    });

    // Если у смены грейд не задан — ограничений нет
    expect(checkGradeEligibility(null, null).allowed).toBe(true);
  });
});
