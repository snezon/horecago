import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { hireApplication, releaseHire } from "@/lib/domain/hiring";
import { runAutoHire } from "@/lib/domain/auto-hire";
import { signMessengerLinkToken, verifyMessengerLinkToken } from "@/lib/messenger-notify";
import { workerFilterWhere } from "@/lib/domain/worker-filter";
import { csvCell } from "@/lib/csv";
import { reconcileUpdWithTimesheet } from "@/lib/domain/diadoc-upd";
import type { AgencyTimesheetSummary } from "@/lib/domain/vms";

describe("Волна 2 — инварианты СБ, найма, мессенджеров, фильтров и УПД", () => {
  beforeEach(resetDb);

  it("hireApplication блокирует REJECTED/BLACKLIST и пересечение смен", async () => {
    const hr = await prisma.user.create({ data: { email: "hr@h.test", role: "HR" } });
    const hotel = await prisma.org.create({ data: { name: "Hotel", type: "CLIENT" } });
    const pos = await prisma.position.create({ data: { name: "Бармен" } });
    const wBlocked = await prisma.user.create({ data: { email: "w1@h.test", role: "WORKER" } });
    const wBusy = await prisma.user.create({ data: { email: "w2@h.test", role: "WORKER" } });

    await prisma.workerOrgClearance.create({
      data: { orgId: hotel.id, workerId: wBlocked.id, sbStatus: "REJECTED" },
    });

    const shift1 = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Смена 1",
        description: "",
        address: "Москва",
        payment: 4000,
        headcount: 2,
        shiftStart: new Date("2027-01-10T10:00:00Z"),
        shiftEnd: new Date("2027-01-10T18:00:00Z"),
      },
    });
    const shift2 = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Смена 2 (пересекается)",
        description: "",
        address: "Москва",
        payment: 4000,
        headcount: 2,
        shiftStart: new Date("2027-01-10T14:00:00Z"),
        shiftEnd: new Date("2027-01-10T22:00:00Z"),
      },
    });

    const appBlocked = await prisma.application.create({
      data: { shiftId: shift1.id, workerId: wBlocked.id, status: "PENDING" },
    });
    expect(await hireApplication(appBlocked.id)).toBe("BLOCKED");

    const appBusy1 = await prisma.application.create({
      data: { shiftId: shift1.id, workerId: wBusy.id, status: "PENDING" },
    });
    const appBusy2 = await prisma.application.create({
      data: { shiftId: shift2.id, workerId: wBusy.id, status: "PENDING" },
    });
    expect(await hireApplication(appBusy1.id)).toBe("HIRED");
    expect(await hireApplication(appBusy2.id)).toBe("CONFLICT");

    // releaseHire запрещает снимать оплаченную смену
    await prisma.application.update({
      where: { id: appBusy1.id },
      data: { payoutStatus: "PAID" },
    });
    expect(await releaseHire(appBusy1.id, hr.id, hotel.id)).toBe("LOCKED");
  });

  it("runAutoHire не нанимает неотвеченные HR-инвайты и завышенные агентские ставки", async () => {
    const hr = await prisma.user.create({ data: { email: "hr2@h.test", role: "HR" } });
    const pos = await prisma.position.create({ data: { name: "Клинер" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        positionId: pos.id,
        title: "Уборка",
        description: "",
        address: "Москва",
        city: "Москва",
        hourlyRate: 500,
        payment: 4000,
        headcount: 2,
        autoHire: true,
        autoHireDecideAt: new Date("2027-01-01T10:00:00Z"),
        shiftStart: new Date("2027-01-01T18:00:00Z"),
        shiftEnd: new Date("2027-01-01T23:00:00Z"),
      },
    });
    const wHrInv = await prisma.user.create({
      data: {
        email: "hrinv@h.test",
        role: "WORKER",
        workerProfile: { create: { city: "Москва" } },
      },
    });
    const wExpensive = await prisma.user.create({
      data: {
        email: "exp@h.test",
        role: "WORKER",
        workerProfile: { create: { city: "Москва" } },
      },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: wHrInv.id, status: "PENDING", initiator: "HR" },
    });
    await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: wExpensive.id,
        status: "PENDING",
        initiator: "AGENCY",
        quotedHourlyRate: 5000,
      },
    });

    const res = await runAutoHire(new Date("2027-01-01T12:00:00Z"));
    expect(res.hired).toHaveLength(0);
  });

  it("signMessengerLinkToken / verifyMessengerLinkToken стабильны в 100% из 200 генераций", () => {
    for (let i = 0; i < 200; i++) {
      const uid = `cm_user_${i}_test`;
      const tok = signMessengerLinkToken(uid, 1_700_000_000 + i);
      expect(verifyMessengerLinkToken(tok, 86_400, 1_700_000_000 + i + 5)).toBe(uid);
    }
  });

  it("workerFilterWhere не исключает граждан РФ при workPermit=true", async () => {
    const ru = await prisma.user.create({
      data: {
        email: "ru@h.test",
        role: "WORKER",
        workerProfile: { create: { isRussianCitizen: true, hasWorkPermit: false } },
      },
    });
    const foreignNoPermit = await prisma.user.create({
      data: {
        email: "f0@h.test",
        role: "WORKER",
        workerProfile: { create: { isRussianCitizen: false, hasWorkPermit: false } },
      },
    });
    const foreignWithPermit = await prisma.user.create({
      data: {
        email: "f1@h.test",
        role: "WORKER",
        workerProfile: { create: { isRussianCitizen: false, hasWorkPermit: true } },
      },
    });

    const found = await prisma.workerProfile.findMany({
      where: workerFilterWhere(
        { city: null, metro: null, medBook: false, workPermit: true, maxPayment: null },
        new Date(),
      ),
      select: { userId: true },
    });
    const ids = found.map((x) => x.userId);
    expect(ids).toContain(ru.id);
    expect(ids).toContain(foreignWithPermit.id);
    expect(ids).not.toContain(foreignNoPermit.id);
  });

  it("csvCell нейтрализует одиночный \\r (без обхода формул)", () => {
    const out = csvCell("Отель\r=CMD|' /C calc'!A0");
    expect(out).not.toContain("\r");
    expect(out).not.toContain("\n");
  });

  it("reconcileUpdWithTimesheet ловит расхождение по НДС/totalWithVat и чужому ИНН", () => {
    const agencySummary: AgencyTimesheetSummary = {
      agencyId: "ag1",
      agencyName: "Агентство 1",
      agencyLegalName: "ООО Агентство 1",
      agencyInn: "7701234567",
      agencyKpp: null,
      agencyEdoId: null,
      agencyAddress: null,
      contractNumber: null,
      contractDate: null,
      vatRate: 0,
      commissionPct: 3,
      paymentDays: 14,
      shiftsCount: 1,
      totalHours: 10,
      subtotal: 5000,
      vatAmount: 0,
      totalWithVat: 5000,
      commissionAmount: 150,
      groupedLines: [
        {
          departmentName: "Хаускипинг",
          serviceName: "Услуги персонала",
          hourlyRate: 500,
          hours: 10,
          subtotal: 5000,
          vatAmount: 0,
          totalWithVat: 5000,
        },
      ],
    };

    // Завышенный НДС (totalWithVat=6000 вместо 5000) -> DISCREPANCY
    const badVat = reconcileUpdWithTimesheet(
      {
        docNumber: "1",
        docDate: "01.12.2026",
        sellerName: "ООО Агентство 1",
        sellerInn: "7701234567",
        buyerName: "Отель",
        buyerInn: "7709999999",
        totalHours: 10,
        subtotal: 5000,
        totalWithVat: 6000,
        lines: [
          {
            lineNumber: 1,
            name: "Хаускипинг Услуги персонала",
            unit: "час",
            hours: 10,
            hourlyRate: 500,
            subtotal: 5000,
            vatRate: "20%",
            totalWithVat: 6000,
          },
        ],
      },
      [agencySummary],
      "7709999999",
    );
    expect(badVat.status).toBe("DISCREPANCY");

    // Чужой ИНН продавца -> AGENCY_NOT_FOUND (не подставляем единственное агентство!)
    const wrongSeller = reconcileUpdWithTimesheet(
      {
        docNumber: "2",
        docDate: "01.12.2026",
        sellerName: "ООО Левое",
        sellerInn: "9999999999",
        buyerName: "Отель",
        buyerInn: "7709999999",
        totalHours: 10,
        subtotal: 5000,
        totalWithVat: 5000,
        lines: [],
      },
      [agencySummary],
      "7709999999",
    );
    expect(wrongSeller.status).toBe("AGENCY_NOT_FOUND");
  });
});
