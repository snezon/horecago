import { describe, it, expect } from "vitest";
import {
  validateRussianInn,
  validatePassportFormat,
  validateMedBookInfo,
} from "@/lib/domain/verification";

describe("candidate verification (INN, Passport, MedBook)", () => {
  it("проверяет контрольную сумму 12-значного ИНН физлица", () => {
    expect(validateRussianInn("773389360201")).toBe(true);
    expect(validateRussianInn("772313631820")).toBe(true);
    expect(validateRussianInn("773389360200")).toBe(false); // неверная контрольная цифра
    expect(validateRussianInn("000000000000")).toBe(false);
    expect(validateRussianInn("123456")).toBe(false);
  });

  it("валидирует серию и номер паспорта РФ", () => {
    expect(validatePassportFormat("4523", "780166").valid).toBe(true);
    expect(validatePassportFormat("452", "780166").valid).toBe(false);
    expect(validatePassportFormat("0000", "123456").valid).toBe(false);
  });

  it("проверяет медкнижку (ЛМК) и ловит просрочку", () => {
    const now = new Date("2026-12-04T00:00:00Z");
    expect(
      validateMedBookInfo({
        medBookNumber: "7700123456",
        expiresAt: new Date("2027-05-01T00:00:00Z"),
        hasScan: true,
        now,
      }).valid,
    ).toBe(true);

    expect(
      validateMedBookInfo({
        medBookNumber: "7700123456",
        expiresAt: new Date("2026-10-01T00:00:00Z"),
        hasScan: true,
        now,
      }).valid,
    ).toBe(false);

    expect(
      validateMedBookInfo({
        medBookNumber: null,
        expiresAt: null,
        hasScan: false,
        now,
      }).valid,
    ).toBe(false);
  });
});
