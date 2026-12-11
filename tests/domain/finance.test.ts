import { describe, it, expect } from "vitest";
import {
  splitHotelPayment,
  calculateDepositInvoiceBreakdown,
  netRateForProvider,
  grossRateFromProviderNet,
  checkWorkerPayoutRequisites,
  classifyWorkerEarning,
  PLATFORM_COMMISSION_PCT,
} from "@/lib/domain/finance";

describe("finance domain (Агентская модель −10% + балансы + реквизиты Jump)", () => {
  it("splitHotelPayment, netRateForProvider и grossRateFromProviderNet точно делят цену отеля (90% поставщику / 10% платформе)", () => {
    expect(PLATFORM_COMMISSION_PCT).toBe(10);
    expect(splitHotelPayment(8500)).toEqual({
      hotelAmount: 8500,
      commissionPct: 10,
      platformCommission: 850,
      providerAmount: 7650,
    });
    expect(netRateForProvider(1000)).toBe(900);
    expect(netRateForProvider(8500)).toBe(7650);
    // Обратное преобразование без дрейфа округления
    expect(grossRateFromProviderNet(900, 1000)).toBe(1000);
    expect(grossRateFromProviderNet(990, 1000)).toBe(1100);

    // Разбивка счёта пополнения кошелька: 1000 ₽ → 900 ₽ самозанятым (без НДС) + 100 ₽ комиссия (без НДС 95,24 ₽ + НДС 5% = 4,76 ₽)
    expect(calculateDepositInvoiceBreakdown(1000)).toEqual({
      totalAmount: 1000,
      workerPayoutAmount: 900,
      commissionAmount: 100,
      commissionWithoutVat: 95.24,
      commissionVatPct: 5,
      commissionVatAmount: 4.76,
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

    // До закрытия супервайзером — заморожено (8.5ч * 1000 * 0.9 = 7650 ₽, ставка на руки 900 ₽/ч)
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
      hourlyRate: 900,
      amount: 7650,
    });

    // Супервайзер закрыл по факту 5 часов — доступно к выводу 4500 ₽ (5ч * 900 ₽/ч)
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
      hourlyRate: 900,
      amount: 4500,
    });

    // Выплачено через Jump.Finance — 4500 ₽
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
    expect(paid.amount).toBe(4500);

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
