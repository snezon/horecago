import { describe, it, expect } from "vitest";
import {
  splitHotelPayment,
  calculateDepositInvoiceBreakdown,
  calculateWorkerShiftBreakdown,
  netRateForProvider,
  grossRateFromProviderNet,
  checkWorkerPayoutRequisites,
  classifyWorkerEarning,
  PLATFORM_COMMISSION_PCT,
  DEPOSIT_TOPUP_COMMISSION_PCT,
  WORKER_NPD_TAX_PCT,
} from "@/lib/domain/finance";

describe("finance domain (0% при пополнении + 5% с выплат + разбивка для самозанятых)", () => {
  it("splitHotelPayment, netRateForProvider и grossRateFromProviderNet точно делят цену отеля (95% к выплате / 5% платформе)", () => {
    expect(PLATFORM_COMMISSION_PCT).toBe(5);
    expect(DEPOSIT_TOPUP_COMMISSION_PCT).toBe(0);
    expect(WORKER_NPD_TAX_PCT).toBe(6);

    expect(splitHotelPayment(1000)).toEqual({
      hotelAmount: 1000,
      commissionPct: 5,
      platformCommission: 50,
      providerAmount: 950,
    });
    expect(splitHotelPayment(8500)).toEqual({
      hotelAmount: 8500,
      commissionPct: 5,
      platformCommission: 425,
      providerAmount: 8075,
    });
    expect(netRateForProvider(1000)).toBe(950);
    expect(netRateForProvider(8500)).toBe(8075);
    // Обратное преобразование без дрейфа округления
    expect(grossRateFromProviderNet(950, 1000)).toBe(1000);
    expect(grossRateFromProviderNet(1045, 1000)).toBe(1100);

    // Пополнение кошелька отеля: 0% комиссии при пополнении (100% без НДС на баланс)
    expect(calculateDepositInvoiceBreakdown(1000)).toEqual({
      totalAmount: 1000,
      workerPayoutAmount: 1000,
      commissionAmount: 0,
      commissionWithoutVat: 0,
      commissionVatPct: 5,
      commissionVatAmount: 0,
    });

    // Явный расчёт комиссии 5% (в т.ч. НДС 5/105) для отчёта агента / УПД
    expect(calculateDepositInvoiceBreakdown(1000, 5)).toEqual({
      totalAmount: 1000,
      workerPayoutAmount: 950,
      commissionAmount: 50,
      commissionWithoutVat: 47.62,
      commissionVatPct: 5,
      commissionVatAmount: 2.38,
    });
  });

  it("calculateWorkerShiftBreakdown считает доход (чек НПД), расходы (комиссия 5% + налог 6%) и сумму к получению", () => {
    expect(calculateWorkerShiftBreakdown(1000)).toEqual({
      grossAmount: 1000,
      commissionPct: 5,
      platformCommission: 50,
      payoutToCard: 950,
      taxPct: 6,
      npdTaxAmount: 60,
      totalExpenses: 110,
      netAfterTax: 890,
    });

    // Для ИП без НПД налог НПД = 0 (оплачивается по своему режиму ИП)
    expect(calculateWorkerShiftBreakdown(1000, 5, "IP")).toEqual({
      grossAmount: 1000,
      commissionPct: 5,
      platformCommission: 50,
      payoutToCard: 950,
      taxPct: 0,
      npdTaxAmount: 0,
      totalExpenses: 50,
      netAfterTax: 950,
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

    // До закрытия супервайзером — заморожено (8.5ч * 1000 = 8500 ₽ gross, 5% = 425 ₽, к выплате 8075 ₽, ставка на руки 950 ₽/ч)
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
      hourlyRate: 950,
      grossHourlyRate: 1000,
      grossAmount: 8500,
      commissionPct: 5,
      platformCommission: 425,
      amount: 8075,
    });

    // Супервайзер закрыл по факту 5 часов — доступно к выводу 4750 ₽ (5000 ₽ − 5% = 4750 ₽)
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
      hourlyRate: 950,
      grossHourlyRate: 1000,
      grossAmount: 5000,
      commissionPct: 5,
      platformCommission: 250,
      amount: 4750,
    });

    // Выплачено через Jump.Finance — 4750 ₽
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
    expect(paid.amount).toBe(4750);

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
