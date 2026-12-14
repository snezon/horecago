import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { resetDb } from "../helpers/db";
import {
  buildAgencyGostQrPayload,
  cancelAgencyPayoutRequest,
  createAgencyPayoutRequest,
  extractAgencyPayoutRequestNumber,
  generateAgencyPayout1CExchangeTxt,
  generateAgencyPayoutQrPng,
  parseFrozenAgencyRequisites,
} from "@/lib/domain/agency-payouts";
import {
  normalizeTbankOperation,
  reconcileTbankAgencyPayoutOperations,
} from "@/lib/domain/tbank-api";

describe("agency payout requests (ГОСТ-QR для Т-Бизнеса + 1С .txt + авто-Оплачено по выписке)", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("формирует валидный ГОСТ Р 56042-2014 (ST00012) QR-код, PNG и файл 1CClientBankExchange", async () => {
    const reqOoo = {
      legalName: 'ООО "Кадры Про"',
      inn: "7707083893",
      kpp: "770701001",
      bankAccount: "40702810100000012345",
      bankBik: "044525974",
      bankName: "АО «ТБанк»",
      bankCorrAccount: "30101810145250000974",
      vatRate: 0,
    };

    const purpose = "Выплата HR-агентству по заявке PAY-20261214-ABCD за 2 смены. Без НДС";
    const payload = buildAgencyGostQrPayload({
      requisites: reqOoo,
      amountRub: 9500,
      purpose,
      payerInn: "310259579703",
    });

    expect(payload).toContain("ST00012|");
    expect(payload).toContain("PersonalAcc=40702810100000012345");
    expect(payload).toContain("BIC=044525974");
    expect(payload).toContain("PayeeINN=7707083893");
    expect(payload).toContain("KPP=770701001");
    expect(payload).toContain("Sum=950000");
    expect(payload).toContain("PAY-20261214-ABCD");
    expect(extractAgencyPayoutRequestNumber(purpose)).toBe("PAY-20261214-ABCD");

    // Для ИП (12 цифр ИНН) КПП не добавляется
    const ipPayload = buildAgencyGostQrPayload({
      requisites: { ...reqOoo, inn: "310259579703", kpp: null },
      amountRub: 950,
      purpose,
    });
    expect(ipPayload).not.toContain("KPP=");
    expect(ipPayload).toContain("Sum=95000");

    // PNG-буфер начинается с валидной PNG-сигнатуры
    const png = await generateAgencyPayoutQrPng(payload);
    expect(png.subarray(0, 4).toString("hex")).toBe("89504e47");

    // Файл 1CClientBankExchange для Т-Бизнеса
    const txt = generateAgencyPayout1CExchangeTxt({
      requestNumber: "PAY-20261214-ABCD",
      createdAt: new Date("2026-12-14T10:00:00Z"),
      amountRub: 9500,
      purpose,
      requisites: reqOoo,
    });
    expect(txt.content).toContain("1CClientBankExchange");
    expect(txt.content).toContain("СекцияДокумент=Платежное поручение");
    expect(txt.content).toContain("Сумма=9500.00");
    expect(txt.content).toContain("ПолучательИНН=7707083893");
    expect(txt.content).toContain("ПолучательСчет=40702810100000012345");
    expect(txt.buffer.length).toBeGreaterThan(200);
  });

  it("создаёт заявку, защищает от двойной выплаты, отменяет и автоматически закрывает по DEBIT-выписке Т-Банка", async () => {
    const pos = await prisma.position.create({ data: { name: "Официант" } });
    const hr = await prisma.user.create({
      data: { email: "hr-pay@hotel.ru", role: "HR", name: "HR" },
    });
    const agencyOwner = await prisma.user.create({
      data: { email: "owner-pay@agency.ru", role: "AGENCY", name: "Директор" },
    });
    const worker = await prisma.user.create({
      data: { email: "worker-pay@worker.ru", role: "WORKER", name: "Иванов Иван" },
    });

    const hotelOrg = await prisma.org.create({
      data: { name: "Отель Центр", type: "CLIENT", inn: "7707083893" },
    });
    // Сначала без реквизитов — должна быть блокировка
    const agencyOrg = await prisma.org.create({
      data: { name: "Агентство Выплата", type: "AGENCY" },
    });
    await prisma.membership.create({
      data: { userId: agencyOwner.id, orgId: agencyOrg.id, role: "OWNER" },
    });

    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotelOrg.id,
        positionId: pos.id,
        title: "Банкет",
        description: "Обслуживание банкета",
        shiftStart: new Date("2026-12-10T06:00:00Z"),
        shiftEnd: new Date("2026-12-10T16:00:00Z"),
        hourlyRate: 1000,
        payment: 10000,
        address: "Москва",
        status: "CLOSED",
      },
    });
    const app = await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        agencyId: agencyOrg.id,
        initiator: "AGENCY",
        status: "HIRED",
        outcome: "SHOWED",
        actualMinutes: 600,
        supervisorConfirmedAt: new Date("2026-12-10T17:00:00Z"),
        snapshotHourlyRate: 1000,
        snapshotCommissionPct: 5,
      },
    });

    const blocked = await createAgencyPayoutRequest({
      agencyOrgId: agencyOrg.id,
      sendTelegram: false,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("MISSING_REQUISITES");

    // Заполняем валидные реквизиты Т-Банка
    await prisma.org.update({
      where: { id: agencyOrg.id },
      data: {
        legalName: 'ООО "Агентство Выплата"',
        inn: "7707083893",
        kpp: "770701001",
        bankAccount: "40702810100000012345",
        bankBik: "044525974",
        bankName: "АО «ТБанк»",
        bankCorrAccount: "30101810145250000974",
        vatRate: 0,
      },
    });

    // Создаём заявку: 10 000 ₽ − 5% = 9 500 ₽
    const created = await createAgencyPayoutRequest({
      agencyOrgId: agencyOrg.id,
      requestedByUserId: agencyOwner.id,
      sendTelegram: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("expected ok");
    expect(created.grossAmountRub).toBe(10000);
    expect(created.commissionAmountRub).toBe(500);
    expect(created.netPayoutRub).toBe(9500);

    // Повторный запрос сразу же не должен дублировать выплату
    const dup = await createAgencyPayoutRequest({
      agencyOrgId: agencyOrg.id,
      sendTelegram: false,
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe("NO_PAYABLE_SHIFTS");

    // Проверяем отмену и повторное создание
    expect(await cancelAgencyPayoutRequest(created.requestId)).toBe(true);
    const recreated = await createAgencyPayoutRequest({
      agencyOrgId: agencyOrg.id,
      sendTelegram: false,
    });
    expect(recreated.ok).toBe(true);
    if (!recreated.ok) throw new Error("expected recreated");

    const stored = await prisma.agencyPayoutRequest.findUniqueOrThrow({
      where: { id: recreated.requestId },
    });
    expect(parseFrozenAgencyRequisites(stored.requisitesJson)?.inn).toBe("7707083893");

    // Автоматическая сверка по исходящему списанию (DEBIT) в выписке Т-Банка
    const ops = [
      // Неверная сумма — отсекается
      normalizeTbankOperation({
        operationId: "tbank-deb-wrong",
        typeOfOperation: "Debit",
        operationStatus: "Transaction",
        accountAmount: 9499,
        payPurpose: `Выплата по заявке ${recreated.requestNumber}`,
        receiver: { inn: "7707083893" },
      })!,
      // Точное совпадение суммы, ИНН получателя и кода PAY-...
      normalizeTbankOperation({
        operationId: "tbank-deb-ok-1",
        typeOfOperation: "Debit",
        operationStatus: "Transaction",
        accountAmount: 9500,
        payPurpose: `Выплата HR-агентству по заявке ${recreated.requestNumber}. Без НДС`,
        receiver: { inn: "7707083893" },
      })!,
    ];

    const recon = await reconcileTbankAgencyPayoutOperations(ops);
    expect(recon.agencyPaidCount).toBe(1);
    expect(recon.agencyPaidTotalRub).toBe(9500);
    expect(recon.agencyPaidRequests).toEqual([recreated.requestNumber]);
    expect(recon.skipped).toHaveLength(1);

    const paidReq = await prisma.agencyPayoutRequest.findUniqueOrThrow({
      where: { id: recreated.requestId },
    });
    expect(paidReq.status).toBe("PAID");
    expect(paidReq.bankOperationId).toBe("tbank-deb-ok-1");

    const paidApp = await prisma.application.findUniqueOrThrow({ where: { id: app.id } });
    expect(paidApp.payoutStatus).toBe("PAID");
    expect(paidApp.paidAt).not.toBeNull();

    // Идемпотентность повторного прогона выписки
    const replay = await reconcileTbankAgencyPayoutOperations(ops);
    expect(replay.agencyPaidCount).toBe(0);

    // Уведомление об оплате пришло владельцу агентства
    const notifs = await prisma.notification.findMany({ where: { userId: agencyOwner.id } });
    expect(notifs.some((n) => n.title.includes("Выплата перечислена"))).toBe(true);
  });
});
