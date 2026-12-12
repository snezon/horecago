import { describe, it, expect } from "vitest";
import {
  assessAgencyPayoutRequisites,
  validateRussianOrgInn,
  validateRussianBik,
  validateRussianBankAccount,
  validateRussianCorrAccount,
} from "@/lib/domain/agency-requisites";
import { buildTbankAgencyPayoutPayload } from "@/lib/domain/tbank-api";

describe("agency-requisites & T-Bank Business API payout payload", () => {
  // Реальный валидный 10-значный ИНН юрлица (Т-Банк: 7710140679) и 12-значный ИНН ИП (7707083893 -> 10, 500100732259 -> 12)
  const validOooInn = "7710140679";
  const validIpInn = "500100732259";

  it("валидирует контрольную сумму ИНН юрлица (10 цифр) и ИП (12 цифр)", () => {
    expect(validateRussianOrgInn(validOooInn)).toBe(true);
    expect(validateRussianOrgInn("7710140670")).toBe(false);
    expect(validateRussianOrgInn(validIpInn)).toBe(true);
    expect(validateRussianOrgInn("500100732250")).toBe(false);
    expect(validateRussianOrgInn("0000000000")).toBe(false);
    expect(validateRussianOrgInn("12345")).toBe(false);
  });

  it("валидирует БИК, расчётный и корреспондентский счета", () => {
    expect(validateRussianBik("044525974")).toBe(true);
    expect(validateRussianBik("144525974")).toBe(false);
    expect(validateRussianBankAccount("40702810100000123456")).toBe(true);
    expect(validateRussianBankAccount("40702810100000")).toBe(false);
    expect(validateRussianCorrAccount("30101810145250000974")).toBe(true);
    expect(validateRussianCorrAccount("40702810145250000974")).toBe(false);
  });

  it("требует КПП для ООО (10-значный ИНН), но не требует для ИП (12-значный ИНН)", () => {
    const oooWithoutKpp = assessAgencyPayoutRequisites({
      legalName: "ООО «ПрофСтафф»",
      inn: validOooInn,
      kpp: null,
      bankAccount: "40702810100000123456",
      bankBik: "044525974",
      bankName: "АО «ТБанк»",
      bankCorrAccount: "30101810145250000974",
      vatRate: 20,
    });
    expect(oooWithoutKpp.ready).toBe(false);
    expect(oooWithoutKpp.missing).toContain("КПП (9 цифр для ООО/юрлица)");

    const oooWithKpp = assessAgencyPayoutRequisites({
      legalName: "ООО «ПрофСтафф»",
      inn: validOooInn,
      kpp: "771301001",
      bankAccount: "40702810100000123456",
      bankBik: "044525974",
      bankName: "АО «ТБанк»",
      bankCorrAccount: "30101810145250000974",
      vatRate: 20,
    });
    expect(oooWithKpp.ready).toBe(true);
    expect(oooWithKpp.summary).toContain("НДС 20%");

    const ipWithoutKpp = assessAgencyPayoutRequisites({
      legalName: "ИП Иванов Иван Иванович",
      inn: validIpInn,
      kpp: null,
      bankAccount: "40802810100000123456",
      bankBik: "044525974",
      bankName: "АО «ТБанк»",
      bankCorrAccount: "30101810145250000974",
      vatRate: 0,
    });
    expect(ipWithoutKpp.ready).toBe(true);
    expect(ipWithoutKpp.summary).toContain("без НДС");
  });

  it("формирует валидный payload для POST /api/v1/payment/ruble-transfer/pay Т-Банка", () => {
    const res = buildTbankAgencyPayoutPayload({
      id: "payout-shift-1",
      fromAccountNumber: "40702810900000999999",
      agency: {
        legalName: "ООО «ПрофСтафф»",
        inn: validOooInn,
        kpp: "771301001",
        bankAccount: "40702810100000123456",
        bankBik: "044525974",
        bankName: "АО «ТБанк»",
        bankCorrAccount: "30101810145250000974",
        vatRate: 5,
      },
      amountRub: 10500,
      basePurpose: "Выплата за смену #123 по агентскому договору",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.payload.from.accountNumber).toBe("40702810900000999999");
      expect(res.payload.to).toEqual({
        name: "ООО «ПрофСтафф»",
        inn: validOooInn,
        kpp: "771301001",
        bik: "044525974",
        bankName: "АО «ТБанк»",
        corrAccountNumber: "30101810145250000974",
        accountNumber: "40702810100000123456",
      });
      expect(res.payload.purpose).toContain("В т.ч. НДС 5% — 500.00 руб.");
      expect(res.payload.amount).toBe(10500);
    }
  });

  it("блокирует формирование выплаты при неполных реквизитах", () => {
    const res = buildTbankAgencyPayoutPayload({
      id: "payout-shift-2",
      fromAccountNumber: "40702810900000999999",
      agency: { legalName: "ООО «Без Счёта»", inn: validOooInn },
      amountRub: 5000,
      basePurpose: "Выплата",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.missing.length).toBeGreaterThan(0);
    }
  });
});
