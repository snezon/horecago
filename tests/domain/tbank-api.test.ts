import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { resetDb } from "../helpers/db";
import {
  extractDepositInvoiceNumber,
  normalizeTbankOperation,
  reconcileTbankDepositOperations,
} from "@/lib/domain/tbank-api";
import {
  buildGostPaymentQrPayload,
  generatePaymentQrSvg,
  getPlatformBankRequisites,
} from "@/lib/domain/platform-requisites";

describe("T-Bank OpenAPI statement sync & deposit crediting", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("extractDepositInvoiceNumber извлекает номер счёта DEP-... из назначения платежа", () => {
    expect(
      extractDepositInvoiceNumber(
        "Авансовое пополнение депозитного баланса по счёту № DEP-20261211-A1B2 от 11.12.2026. Без НДС.",
      ),
    ).toBe("DEP-20261211-A1B2");
    expect(extractDepositInvoiceNumber("Оплата по счёту № dep-20261211-ff09")).toBe(
      "DEP-20261211-FF09",
    );
    expect(extractDepositInvoiceNumber("Обычный платёж без номера депозита")).toBeNull();
  });

  it("normalizeTbankOperation корректно отличает проведённый Credit от Authorization и Debit", () => {
    const postedCredit = normalizeTbankOperation({
      operationId: "op-1",
      typeOfOperation: "Credit",
      operationStatus: "Transaction",
      accountAmount: 50000,
      payPurpose: "По счёту DEP-20261211-ABCD",
      payer: { inn: "7707083893" },
    });
    expect(postedCredit).toMatchObject({
      operationId: "op-1",
      type: "CREDIT",
      isPosted: true,
      amountRub: 50000,
      payerInn: "7707083893",
    });

    const hold = normalizeTbankOperation({
      operationId: "op-2",
      typeOfOperation: "Credit",
      operationStatus: "Authorization",
      accountAmount: 50000,
      payPurpose: "По счёту DEP-20261211-ABCD",
    });
    expect(hold?.isPosted).toBe(false);
  });

  it("reconcileTbankDepositOperations атомарно и идемпотентно зачисляет депозит, отсекая чужой ИНН и неверную сумму", async () => {
    const org = await prisma.org.create({
      data: {
        name: "Отель Тест",
        type: "CLIENT",
        inn: "7707083893",
        directBalanceRub: 10000,
      },
    });
    const inv1 = await prisma.hotelDepositInvoice.create({
      data: {
        orgId: org.id,
        invoiceNumber: "DEP-20261211-AA11",
        amountRub: 50000,
        status: "AWAITING_BANK",
      },
    });
    const inv2 = await prisma.hotelDepositInvoice.create({
      data: {
        orgId: org.id,
        invoiceNumber: "DEP-20261211-BB22",
        amountRub: 100000,
        status: "AWAITING_BANK",
      },
    });

    const ops = [
      // Неверная сумма — должен быть пропущен
      normalizeTbankOperation({
        operationId: "bank-op-wrong-sum",
        typeOfOperation: "Credit",
        operationStatus: "Transaction",
        accountAmount: 49999,
        payPurpose: `Пополнение ${inv1.invoiceNumber}`,
        payer: { inn: "7707083893" },
      })!,
      // Чужой ИНН — должен быть пропущен
      normalizeTbankOperation({
        operationId: "bank-op-wrong-inn",
        typeOfOperation: "Credit",
        operationStatus: "Transaction",
        accountAmount: 100000,
        payPurpose: `Пополнение ${inv2.invoiceNumber}`,
        payer: { inn: "7701111111" },
      })!,
      // Корректный платёж на inv1
      normalizeTbankOperation({
        operationId: "bank-op-ok-1",
        typeOfOperation: "Credit",
        operationStatus: "Transaction",
        accountAmount: 50000,
        payPurpose: `Аванс по счёту ${inv1.invoiceNumber} без НДС`,
        payer: { inn: "7707083893" },
      })!,
    ];

    const first = await reconcileTbankDepositOperations(ops);
    expect(first.creditedCount).toBe(1);
    // При пополнении на 50 000 ₽ комиссия 10% (5 000 ₽) удерживается сразу, на кошелёк зачисляется 45 000 ₽
    expect(first.creditedTotalRub).toBe(45000);
    expect(first.creditedInvoices).toEqual(["DEP-20261211-AA11"]);
    expect(first.skipped).toHaveLength(2);

    const refreshedOrg = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(refreshedOrg.directBalanceRub).toBe(55000);

    const refreshedInv1 = await prisma.hotelDepositInvoice.findUniqueOrThrow({
      where: { id: inv1.id },
    });
    expect(refreshedInv1.status).toBe("CREDITED");
    expect(refreshedInv1.bankOperationId).toBe("bank-op-ok-1");

    // Повторный прогон тех же операций не должен начислить повторно (идемпотентность)
    const second = await reconcileTbankDepositOperations(ops);
    expect(second.creditedCount).toBe(0);
    const afterSecond = await prisma.org.findUniqueOrThrow({ where: { id: org.id } });
    expect(afterSecond.directBalanceRub).toBe(55000);
  });

  it("buildGostPaymentQrPayload и generatePaymentQrSvg формируют валидный QR по ГОСТ Р 56042-2014 (ST00012)", async () => {
    const req = getPlatformBankRequisites();
    const payload = buildGostPaymentQrPayload({
      req,
      amountRub: 50000,
      purpose: "Пополнение кошелька по счёту DEP-20261211-AA11",
      payerInn: "7707083893",
    });
    expect(payload).toContain("ST00012|");
    expect(payload).toContain("PersonalAcc=40802810500004754635");
    expect(payload).toContain("BIC=044525974");
    expect(payload).toContain("CorrespAcc=30101810145250000974");
    expect(payload).toContain("PayeeINN=310259579703");
    expect(payload).toContain("Sum=5000000");
    expect(payload).toContain("PayerINN=7707083893");

    const svg = await generatePaymentQrSvg(payload);
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");
  });
});
