import { describe, expect, it } from "vitest";
import { calculateDepositInvoiceBreakdown, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import {
  commissionUpdNumber,
  decodeDiadocBuffer,
  generateCommissionUpdXml503,
  parseUpdXml,
} from "@/lib/domain/diadoc-upd";
import { getPlatformSignatureAssets } from "@/lib/domain/platform-requisites";

describe("commission UPD (5% commission + 5/105 VAT)", () => {
  it("computes 5% commission and 5% VAT (5/105) without rounding drift", () => {
    for (const amount of [100, 1000, 12345, 100000, 250000]) {
      const b = calculateDepositInvoiceBreakdown(amount, PLATFORM_COMMISSION_PCT);
      expect(b.workerPayoutAmount + b.commissionAmount).toBeCloseTo(amount, 2);
      expect(b.commissionWithoutVat + b.commissionVatAmount).toBeCloseTo(b.commissionAmount, 2);
    }

    const b1000 = calculateDepositInvoiceBreakdown(1000, PLATFORM_COMMISSION_PCT);
    expect(b1000.workerPayoutAmount).toBe(950);
    expect(b1000.commissionAmount).toBe(50);
    expect(b1000.commissionVatAmount).toBe(2.38);
    expect(b1000.commissionWithoutVat).toBe(47.62);
  });

  it("derives deterministic UPD number from deposit invoice number", () => {
    expect(commissionUpdNumber("DEP-20261211-3F6C")).toBe("УПД-20261211-3F6C");
    expect(commissionUpdNumber("1042")).toBe("УПД-1042");
  });

  it("generates valid FNS 5.03 XML for IP seller with 5% VAT and parses back cleanly", () => {
    const b = calculateDepositInvoiceBreakdown(1000, PLATFORM_COMMISSION_PCT);
    const upd = generateCommissionUpdXml503({
      docNumber: commissionUpdNumber("DEP-20261211-3F6C"),
      docDate: new Date("2026-12-11T12:00:00Z"),
      invoiceNumber: "DEP-20261211-3F6C",
      invoiceDate: new Date("2026-12-11T10:00:00Z"),
      paymentDocNumber: "60d3496c-e45c-00ca",
      paymentDocDate: new Date("2026-12-11T12:00:00Z"),
      seller: {
        legalName: "ИП Иванова Снежана Игоревна",
        inn: "310259579703",
        ogrnip: "315313000011285",
        ogrnipDate: "30.09.2015",
      },
      buyer: {
        legalName: 'ООО "Отель Жданов"',
        inn: "7707083893",
        kpp: "770701001",
      },
      commissionWithoutVat: b.commissionWithoutVat,
      vatRate: b.commissionVatPct,
      vatAmount: b.commissionVatAmount,
      commissionTotalWithVat: b.commissionAmount,
    });

    expect(upd.filename).toMatch(/^ON_NSCHFDOPPR_2BM-7707083893-770701001_2BM-310259579703_/);
    const decoded = decodeDiadocBuffer(upd.buffer);
    expect(decoded).toContain('Функция="СЧФДОП"');
    expect(decoded).toContain('<СвИП ИННФЛ="310259579703"><ФИО Фамилия="Иванова" Имя="Снежана" Отчество="Игоревна" /></СвИП>');
    expect(decoded).toContain('НалСт="5%"');
    expect(decoded).toContain('СтТовБезНДС="47.62"');
    expect(decoded).toContain('<СумНал><СумНал>2.38</СумНал></СумНал>');
    expect(decoded).toContain('СтТовУчНал="50.00"');
    expect(decoded).toContain('НомерПРД="60d3496c-e45c-00ca"');
    expect(decoded).toContain('<Подписант СпосПодтПолном="1" ОснПолн="ОГРНИП 315313000011285 от 30.09.2015">');

    const assets = getPlatformSignatureAssets();
    expect(assets.signatureDataUri).toMatch(/^data:image\/png;base64,/);
    expect(assets.fioDataUri).toMatch(/^data:image\/png;base64,/);

    const parsed = parseUpdXml(decoded);
    expect(parsed.docNumber).toBe("УПД-20261211-3F6C");
    expect(parsed.sellerInn).toBe("310259579703");
    expect(parsed.buyerInn).toBe("7707083893");
    expect(parsed.subtotal).toBeCloseTo(47.62, 2);
    expect(parsed.totalWithVat).toBeCloseTo(50, 2);
  });
});
