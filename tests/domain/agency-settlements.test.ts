import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { resetDb } from "../helpers/db";
import {
  generateAllAgencyMonthlySettlements,
  generateAgencyMonthlySettlement,
  parseAgencySettlementDetails,
} from "@/lib/domain/agency-settlements";
import {
  buildAgencyCommissionUpdResponse,
  buildAgencyReportPdfResponse,
} from "@/lib/domain/agency-documents-response";
import { decodeDiadocBuffer, parseUpdXml } from "@/lib/domain/diadoc-upd";

describe("agency monthly settlements (автопакет документов 1-го числа на комиссию 5%)", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("идемпотентно генерирует ежемесячный пакет HR-агентству (5% + НДС 5/105), Отчёт PDF и валидный УПД XML 5.03", async () => {
    const pos = await prisma.position.create({ data: { name: "Горничная" } });
    const hr = await prisma.user.create({
      data: { email: "hr-settle@hotel.ru", role: "HR", name: "HR Отеля" },
    });
    const agencyOwner = await prisma.user.create({
      data: { email: "owner-settle@agency.ru", role: "AGENCY", name: "Директор Агентства" },
    });
    const worker = await prisma.user.create({
      data: { email: "worker-settle@worker.ru", role: "WORKER", name: "Петрова Анна" },
    });

    const hotelOrg = await prisma.org.create({
      data: {
        name: "Отель Садовое",
        legalName: 'ООО "Отель Садовое"',
        inn: "7707083893",
        kpp: "770701001",
        type: "CLIENT",
      },
    });
    const agencyOrg = await prisma.org.create({
      data: {
        name: "Кадры Про",
        legalName: 'ООО "Кадры Про"',
        inn: "7720123456",
        kpp: "772001001",
        address: "г. Москва, ул. Тверская, д. 1",
        type: "AGENCY",
      },
    });
    await prisma.membership.create({
      data: { userId: agencyOwner.id, orgId: agencyOrg.id, role: "OWNER" },
    });

    // Подтверждённая смена в ноябре 2026: 10 ч × 1000 ₽ = 10 000 ₽ (комиссия 5% = 500 ₽, НДС 5/105 = 23.81 ₽)
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotelOrg.id,
        positionId: pos.id,
        title: "Уборка номеров",
        description: "Смена уборки",
        shiftStart: new Date("2026-11-15T06:00:00Z"), // 09:00 МСК
        shiftEnd: new Date("2026-11-15T16:00:00Z"),
        hourlyRate: 1000,
        payment: 10000,
        address: "Москва",
        status: "CLOSED",
      },
    });

    await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        agencyId: agencyOrg.id,
        initiator: "AGENCY",
        status: "HIRED",
        outcome: "SHOWED",
        actualMinutes: 600,
        supervisorConfirmedAt: new Date("2026-11-15T17:00:00Z"),
        snapshotHourlyRate: 1000,
        snapshotCommissionPct: 5,
      },
    });

    // Первый автозапуск за ноябрь 2026
    const first = await generateAllAgencyMonthlySettlements({
      year: 2026,
      month: 11,
      notifyAgencies: true,
    });
    expect(first.created).toBe(1);
    expect(first.totalCommissionRub).toBe(500);

    // Повторный запуск идемпотентен — дубликат не создаётся
    const second = await generateAllAgencyMonthlySettlements({
      year: 2026,
      month: 11,
      notifyAgencies: true,
    });
    expect(second.created).toBe(0);
    expect(second.existing).toBe(1);

    const record = await prisma.agencyMonthlySettlement.findUniqueOrThrow({
      where: {
        agencyOrgId_year_month: { agencyOrgId: agencyOrg.id, year: 2026, month: 11 },
      },
    });
    expect(record.shiftsCount).toBe(1);
    expect(record.confirmedHours).toBe(10);
    expect(record.grossAmountRub).toBe(10000);
    expect(record.commissionPct).toBe(5);
    expect(record.commissionAmountRub).toBe(500);
    expect(record.commissionVatRub).toBe(23.81);
    expect(record.commissionWithoutVatRub).toBe(476.19);
    expect(record.netPayoutRub).toBe(9500);
    expect(record.notifiedAt).not.toBeNull();

    const details = parseAgencySettlementDetails(record.detailsJson);
    expect(details.hotels).toHaveLength(1);
    expect(details.shifts).toHaveLength(1);

    // Уведомление пришло владельцу агентства
    const notifs = await prisma.notification.findMany({ where: { userId: agencyOwner.id } });
    expect(notifs.length).toBeGreaterThanOrEqual(1);
    expect(notifs[0].title).toContain("Ноябрь 2026");

    // Проверяем XML УПД ФНС 5.03 (ИП Иванова С.И. -> ООО "Кадры Про")
    const xmlRes = buildAgencyCommissionUpdResponse({
      settlement: record,
      agencyOrg,
      format: "xml",
    });
    expect(xmlRes.status).toBe(200);
    const xmlBuf = Buffer.from(await xmlRes.arrayBuffer());
    const xmlStr = decodeDiadocBuffer(xmlBuf);
    const parsed = parseUpdXml(xmlStr);
    expect(parsed.sellerInn).toBe("310259579703");
    expect(parsed.buyerInn).toBe("7720123456");
    expect(parsed.subtotal).toBeCloseTo(476.19, 2);
    expect(parsed.totalWithVat).toBeCloseTo(500, 2);

    // Проверяем PDF УПД и Отчёт агента
    const pdfUpdRes = buildAgencyCommissionUpdResponse({
      settlement: record,
      agencyOrg,
      format: "pdf",
    });
    const pdfUpdHtml = await pdfUpdRes.text();
    expect(pdfUpdHtml).toContain(record.updNumber);
    expect(pdfUpdHtml).toContain("500,00");

    const reportRes = buildAgencyReportPdfResponse({ settlement: record, agencyOrg });
    const reportHtml = await reportRes.text();
    expect(reportHtml).toContain(record.docNumber);
    expect(reportHtml).toContain("Петрова Анна");

    // Проверка пропуска пустого месяца (октябрь 2026)
    const empty = await generateAgencyMonthlySettlement({
      agencyOrgId: agencyOrg.id,
      year: 2026,
      month: 10,
      notifyAgency: false,
    });
    expect(empty.status).toBe("SKIPPED");
  });
});
