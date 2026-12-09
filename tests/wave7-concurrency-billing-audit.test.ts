import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { createOrg } from "@/lib/domain/orgs";
import { activateRepresentation, revokeRepresentation } from "@/lib/domain/representation";
import { paymentSummary } from "@/lib/domain/shift-summary";
import { effectiveHourlyRate } from "@/lib/domain/vms";
import { reconcileUpdWithTimesheet, type ParsedUpdDocument } from "@/lib/domain/diadoc-upd";
import { runAutoHire } from "@/lib/domain/auto-hire";
import { markOutcome } from "@/lib/domain/shift-outcome";
import { notifySecurityRejectedToAgency } from "@/lib/domain/operational-alerts";
import { publishDueReviews } from "@/lib/domain/reviews";
import { lookupWorkerFromDatabases } from "@/lib/domain/worker-lookup";
import { matchShift } from "@/lib/domain/matching";
import { applyBounce } from "@/lib/domain/bounce-sync";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true, deliveryId: "d1" }),
}));

describe("Wave 7 — конкурентность, биллинг, 152-ФЗ и доменные инварианты", () => {
  beforeEach(resetDb);

  it("H-3: paymentSummary для DAILY трактует Shift.payment как итоговую сумму за всю смену (совпадает с vms.ts)", () => {
    const shift = {
      kind: "DAILY",
      payment: 30000,
      hourlyRate: null,
      shiftStart: new Date(2026, 9, 1, 10),
      shiftEnd: new Date(2026, 9, 6, 10), // 5 суток
      workHoursPerDay: 10, // 50 часов всего → 600 ₽/ч, 6 000 ₽/сутки
    };
    const rate = effectiveHourlyRate({ quotedHourlyRate: null }, shift);
    expect(rate).toBe(600);

    const summary = paymentSummary(shift).replace(/\s/g, " ");
    expect(summary).toContain("30 000 ₽ за смену");
    expect(summary).toContain("6 000 ₽/сутки");
    expect(summary).toContain("600 ₽/ч");
  });

  it("H-5: reconcileUpdWithTimesheet различает префиксные отделы, несколько ставок и требует buyerInn", () => {
    const upd: ParsedUpdDocument = {
      docNumber: "42",
      docDate: "09.12.2026",
      sellerName: "ООО Агентство",
      sellerInn: "7701234567",
      buyerName: "ООО Отель",
      buyerInn: "", // пустой ИНН покупателя при известном expectedBuyerInn должен дать DISCREPANCY
      lines: [
        {
          lineNumber: 1,
          name: "Услуги официанта (Ресторан Форрест)",
          unit: "ч",
          hours: 10,
          hourlyRate: 500,
          subtotal: 5000,
          vatRate: "без НДС",
          totalWithVat: 5000,
        },
        {
          lineNumber: 2,
          name: "Услуги официанта (Ресторан)",
          unit: "ч",
          hours: 8,
          hourlyRate: 750,
          subtotal: 6000,
          vatRate: "без НДС",
          totalWithVat: 6000,
        },
        {
          lineNumber: 3,
          name: "Услуги официанта (Ресторан)",
          unit: "ч",
          hours: 8,
          hourlyRate: 400,
          subtotal: 3200,
          vatRate: "без НДС",
          totalWithVat: 3200,
        },
      ],
      totalHours: 26,
      subtotal: 14200,
      totalWithVat: 14200,
    };

    const ts = {
      orgId: "o1",
      orgName: "Отель",
      periodFrom: new Date("2026-12-01T00:00:00+03:00"),
      periodTo: new Date("2026-12-31T23:59:59+03:00"),
      byAgency: [
        {
          agencyId: "a1",
          agencyName: "ООО Агентство",
          agencyLegalName: "ООО Агентство",
          agencyInn: "7701234567",
          agencyKpp: null,
          agencyAddress: null,
          agencyEdoId: null,
          contractNumber: "1",
          contractDate: null,
          vatRate: 0,
          commissionPct: 3,
          paymentDays: 14,
          shiftsCount: 3,
          totalHours: 26,
          subtotal: 14200,
          vatAmount: 0,
          totalWithVat: 14200,
          commissionAmount: 426,
          groupedLines: [
            {
              departmentName: "Ресторан",
              serviceName: "Услуги официанта",
              hours: 8,
              hourlyRate: 400,
              subtotal: 3200,
              vatAmount: 0,
              totalWithVat: 3200,
            },
            {
              departmentName: "Ресторан",
              serviceName: "Услуги официанта",
              hours: 8,
              hourlyRate: 750,
              subtotal: 6000,
              vatAmount: 0,
              totalWithVat: 6000,
            },
            {
              departmentName: "Ресторан Форрест",
              serviceName: "Услуги официанта",
              hours: 10,
              hourlyRate: 500,
              subtotal: 5000,
              vatAmount: 0,
              totalWithVat: 5000,
            },
          ],
        },
      ],
      details: [],
      totals: {
        shiftsCount: 3,
        totalHours: 26,
        subtotal: 14200,
        vatAmount: 0,
        totalWithVat: 14200,
        commissionAmount: 426,
      },
    };

    const withEmptyBuyerInn = reconcileUpdWithTimesheet(upd, ts.byAgency, "7709998877");
    expect(withEmptyBuyerInn.buyerInnOk).toBe(false);
    expect(withEmptyBuyerInn.status).toBe("DISCREPANCY");
    expect(withEmptyBuyerInn.lineChecks.every((c) => c.ok)).toBe(true);

    const withMatchingBuyerInn = reconcileUpdWithTimesheet(
      { ...upd, buyerInn: "7709998877" },
      ts.byAgency,
      "7709998877",
    );
    expect(withMatchingBuyerInn.buyerInnOk).toBe(true);
    expect(withMatchingBuyerInn.status).toBe("EXACT_MATCH");
  });

  it("H-6: runAutoHire отклоняет завышенную ставку агентства даже при shift.hourlyRate = null", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-w7@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель W7", ownerUserId: hr.id });
    const pos = await prisma.position.create({ data: { name: "Официант W7" } });
    const now = new Date("2026-12-10T10:00:00Z");

    // 8 часов, payment = 4000 (эффективная ставка 500 ₽/ч), hourlyRate = null
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Банкет W7",
        description: "",
        payment: 4000,
        hourlyRate: null,
        address: "Москва",
        headcount: 1,
        autoHire: true,
        autoHireDecideAt: new Date("2026-12-10T09:50:00Z"),
        shiftStart: new Date("2026-12-11T10:00:00Z"),
        shiftEnd: new Date("2026-12-11T18:00:00Z"),
      },
    });

    const overpriced = await prisma.user.create({
      data: { email: "w1-w7@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({ data: { userId: overpriced.id } });
    await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: overpriced.id,
        initiator: "AGENCY",
        quotedHourlyRate: 9000,
      },
    });

    const res = await runAutoHire(now);
    expect(res.hired).toEqual([]);
  });

  it("M-3 (152-ФЗ): notifySecurityRejectedToAgency не шлёт отказ СБ бывшему (REVOKED) агентству", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-sb-w7@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель СБ W7", ownerUserId: hr.id });
    const agOldUser = await prisma.user.create({
      data: { email: "ag-old@example.com", role: "AGENCY", emailVerifiedAt: new Date() },
    });
    const agOld = await createOrg({ type: "AGENCY", name: "Старое Агентство", ownerUserId: agOldUser.id });
    const agNewUser = await prisma.user.create({
      data: { email: "ag-new@example.com", role: "AGENCY", emailVerifiedAt: new Date() },
    });
    const agNew = await createOrg({ type: "AGENCY", name: "Новое Агентство", ownerUserId: agNewUser.id });

    const worker = await prisma.user.create({
      data: { email: "w-sb-w7@example.com", name: "Пётр", role: "WORKER" },
    });
    await activateRepresentation(worker.id, agOld.id);
    await revokeRepresentation(worker.id, agOld.id);
    await activateRepresentation(worker.id, agNew.id);

    const pos = await prisma.position.create({ data: { name: "Повар W7" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Кухня",
        description: "",
        payment: 4500,
        address: "Москва",
        headcount: 1,
        shiftStart: new Date("2026-12-15T09:00:00Z"),
        shiftEnd: new Date("2026-12-15T18:00:00Z"),
      },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: worker.id, agencyId: agOld.id, status: "REJECTED" },
    });
    const shift2 = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Кухня 2",
        description: "",
        payment: 4500,
        address: "Москва",
        headcount: 1,
        shiftStart: new Date("2026-12-16T09:00:00Z"),
        shiftEnd: new Date("2026-12-16T18:00:00Z"),
      },
    });
    await prisma.application.create({
      data: { shiftId: shift2.id, workerId: worker.id, agencyId: agNew.id, status: "PENDING" },
    });

    await notifySecurityRejectedToAgency({
      orgId: hotel.id,
      orgName: hotel.name,
      workerId: worker.id,
      decision: "REJECTED",
      reason: "Конфиденциальная причина",
    });

    const oldNotes = await prisma.notification.count({ where: { userId: agOldUser.id } });
    const newNotes = await prisma.notification.count({ where: { userId: agNewUser.id } });
    expect(oldNotes).toBe(0);
    expect(newNotes).toBe(1);
  });

  it("H-1: lookupWorkerFromDatabases с allowJumpHydration: false не обращается к Jump и не отдаёт чужие ПДн", async () => {
    const res = await lookupWorkerFromDatabases({
      inn: "770123456789",
      includeSensitive: true,
      allowJumpHydration: false,
    });
    const jumpSource = res.sources.find((s) => s.id === "jump");
    expect(jumpSource?.status).toBe("WARN");
    expect(res.fields.passportSeries).toBeNull();
  });

  it("H-7 & M-12 & M-15 & M-16: markOutcome dedupeKey, publishDueReviews, cityKeyOf и bounce recipient fallback", async () => {
    // M-15: matching использует cityKeyOf («г. Москва» == «Москва», «Орёл» == «Орел»)
    const m = matchShift(
      {
        city: "г. Москва",
        metro: null,
        requireMedBook: false,
        requireWorkPermit: false,
        shiftStart: new Date("2026-12-20T09:00:00Z"),
        payment: 4000,
      },
      {
        city: "Москва",
        metro: null,
        hasMedBook: false,
        medBookExpiresAt: null,
        isRussianCitizen: true,
        hasWorkPermit: false,
        minPayment: null,
      },
    );
    expect(m.fits).toBe(true);

    // M-16: applyBounce падает на recipient fallback, если messageId не совпал
    const now = new Date("2026-12-10T12:00:00Z");
    await prisma.emailDelivery.create({
      data: {
        messageId: "<real-id@horecago.tech>",
        email: "bounced@example.com",
        kind: "MAGIC_LINK",
        createdAt: new Date("2026-12-10T11:00:00Z"),
      },
    });
    const applied = await applyBounce(
      {
        messageId: "<unmatched-ref@other.mx>",
        recipient: "bounced@example.com",
        code: "5.1.1",
        diagnostic: "User unknown",
        remoteMta: "mx.example.com",
      },
      now,
    );
    expect(applied).toBe(true);
    const delivery = await prisma.emailDelivery.findUnique({
      where: { messageId: "<real-id@horecago.tech>" },
    });
    expect(delivery?.status).toBe("BOUNCED");

    // H-7 & M-12: markOutcome с PROCESSING возвращает FROZEN, publishDueReviews работает атомарно
    const hr = await prisma.user.create({
      data: { email: "hr-mo@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель MO", ownerUserId: hr.id });
    const worker = await prisma.user.create({
      data: { email: "w-mo@example.com", role: "WORKER" },
    });
    const pos = await prisma.position.create({ data: { name: "Клинер MO" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Смена MO",
        description: "",
        payment: 4000,
        address: "Москва",
        headcount: 1,
        hiredCount: 1,
        shiftStart: new Date("2026-11-01T09:00:00Z"),
        shiftEnd: new Date("2026-11-01T17:00:00Z"),
      },
    });
    const app = await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        status: "HIRED",
        payoutStatus: "PROCESSING",
      },
    });
    expect(await markOutcome(app.id, hr.id, "SHOWED", now)).toBe("FROZEN");

    await prisma.review.create({
      data: {
        shiftId: shift.id,
        authorId: worker.id,
        subjectId: hr.id,
        authorRole: "WORKER",
        rating: 5,
        publishedAt: null,
      },
    });
    expect(await publishDueReviews(now)).toBe(1);
    expect(await publishDueReviews(now)).toBe(0);
  });
});
