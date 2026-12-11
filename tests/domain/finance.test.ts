import { describe, it, expect } from "vitest";
import {
  calculateDirectModel1,
  checkWorkerPayoutRequisites,
  classifyWorkerEarning,
  DIRECT_PLATFORM_COMMISSION_PCT,
} from "@/lib/domain/finance";

describe("finance domain (Модель 1 + балансы + реквизиты Jump)", () => {
  it("calculateDirectModel1 считает 100% исполнителю и 10% комиссии сверху с отеля", () => {
    expect(DIRECT_PLATFORM_COMMISSION_PCT).toBe(10);
    expect(calculateDirectModel1(8500)).toEqual({
      workerAmount: 8500,
      commissionPct: 10,
      platformCommission: 850,
      hotelTotal: 9350,
    });
  });

  it("checkWorkerPayoutRequisites проверяет все поля для Jump.Finance (СБП и р/с)", () => {
    const validSbp = checkWorkerPayoutRequisites({
      fullName: "Иванова Мария Александровна",
      inn: "310259579703",
      birthDate: "1995-05-12",
      passportSeries: "4510",
      passportNumber: "123456",
      payoutMethod: "SBP",
      payoutPhone: "+79261234567",
      payoutBankName: "Т-Банк (Тинькофф)",
    });
    expect(validSbp.ready).toBe(true);
    expect(validSbp.missing).toEqual([]);
    expect(validSbp.summary).toContain("СБП");

    const validBank = checkWorkerPayoutRequisites({
      fullName: "Иванова Мария Александровна",
      inn: "310259579703",
      birthDate: "1995-05-12",
      passportSeries: "4510",
      passportNumber: "123456",
      payoutMethod: "BANK_ACCOUNT",
      payoutBankAccount: "40817810000000001234",
      payoutBankBik: "044525974",
    });
    expect(validBank.ready).toBe(true);
    expect(validBank.summary).toContain("1234");

    const incomplete = checkWorkerPayoutRequisites({
      fullName: "Мария",
      inn: "123",
      payoutMethod: "SBP",
    });
    expect(incomplete.ready).toBe(false);
    expect(incomplete.missing.length).toBeGreaterThanOrEqual(4);
  });

  it("classifyWorkerEarning разделяет Заморожено → Доступно → Выплачено", () => {
    const shift = {
      status: "CLOSED",
      kind: "HOURLY",
      shiftStart: new Date("2026-12-11T09:30:00Z"),
      shiftEnd: new Date("2026-12-11T18:00:00Z"),
      workHoursPerDay: null,
      hourlyRate: 1000,
      payment: 8500,
    };

    // До закрытия супервайзером — заморожено (8.5ч * 1000 = 8500)
    const frozen = classifyWorkerEarning(
      {
        status: "HIRED",
        outcome: null,
        actualMinutes: null,
        supervisorConfirmedAt: null,
        payoutStatus: "PENDING",
        quotedHourlyRate: null,
      },
      shift,
    );
    expect(frozen).toEqual({
      stage: "FROZEN",
      hours: 8.5,
      hourlyRate: 1000,
      amount: 8500,
    });

    // Супервайзер закрыл по факту 5 часов — доступно к выводу 5000
    const available = classifyWorkerEarning(
      {
        status: "HIRED",
        outcome: "SHOWED",
        actualMinutes: 300,
        supervisorConfirmedAt: new Date("2026-12-11T14:30:00Z"),
        payoutStatus: "READY",
        quotedHourlyRate: null,
      },
      shift,
    );
    expect(available).toEqual({
      stage: "AVAILABLE",
      hours: 5,
      hourlyRate: 1000,
      amount: 5000,
    });

    // Отель оплатил — выплачено
    const paid = classifyWorkerEarning(
      {
        status: "HIRED",
        outcome: "SHOWED",
        actualMinutes: 300,
        supervisorConfirmedAt: new Date("2026-12-11T14:30:00Z"),
        payoutStatus: "PAID",
        quotedHourlyRate: null,
      },
      shift,
    );
    expect(paid.stage).toBe("PAID");
    expect(paid.amount).toBe(5000);

    // Невыход — CANCELLED (0 ₽)
    const noShow = classifyWorkerEarning(
      {
        status: "HIRED",
        outcome: "NO_SHOW",
        actualMinutes: 0,
        supervisorConfirmedAt: new Date("2026-12-11T10:00:00Z"),
        payoutStatus: "PENDING",
        quotedHourlyRate: null,
      },
      shift,
    );
    expect(noShow.stage).toBe("CANCELLED");
    expect(noShow.amount).toBe(0);
  });
});
