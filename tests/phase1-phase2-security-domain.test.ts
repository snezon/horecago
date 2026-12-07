import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { safeRelativePath, safeDownloadFilename } from "@/lib/safe-redirect";
import { csvCell, csvQuotedCell } from "@/lib/csv";
import { agencyWorkerFormSchema, boundedIntSchema } from "@/lib/validation/primitives";
import { ensurePendingClearance } from "@/lib/domain/clearances";
import { createOrg } from "@/lib/domain/orgs";
import { mergePosition } from "@/lib/domain/positions";
import { leaveReview } from "@/lib/domain/reviews";
import {
  activateRepresentation,
  revokeRepresentation,
  acceptPendingInvites,
  isRepresented,
} from "@/lib/domain/representation";

describe("safe-redirect и защита Content-Disposition", () => {
  it("блокирует open redirect через // и /\\", () => {
    expect(safeRelativePath("//evil.com")).toBeNull();
    expect(safeRelativePath("/\\evil.com")).toBeNull();
    expect(safeRelativePath("https://evil.com")).toBeNull();
    expect(safeRelativePath("/hr\r\nSet-Cookie: a=1")).toBeNull();
    expect(safeRelativePath("/hr/shifts/123?saved=1#top")).toBe("/hr/shifts/123?saved=1#top");
  });

  it("санитизирует имена скачиваемых файлов", () => {
    expect(safeDownloadFilename('bad"; filename="evil.exe')).toBe("bad___filename__evil.exe");
    expect(safeDownloadFilename("tabel-1c-2026-12-01.csv")).toBe("tabel-1c-2026-12-01.csv");
  });
});

describe("CSV защита от Formula Injection", () => {
  it("нейтрализует формулы Excel и сохраняет числа", () => {
    expect(csvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(csvCell("+SUM(A1:A5)")).toBe("'+SUM(A1:A5)");
    expect(csvCell("@evil")).toBe("'@evil");
    expect(csvCell(1500)).toBe("1500");
    expect(csvQuotedCell("=1+1")).toBe(`"'=1+1"`);
  });
});

describe("Zod-валидация форм (primitives)", () => {
  it("защищает от NaN и ограничивает диапазон целых", () => {
    const s = boundedIntSchema(100, 50_000, 550);
    expect(s.parse("abc")).toBe(550);
    expect(s.parse("NaN")).toBe(550);
    expect(s.parse("999999")).toBe(50_000);
    expect(s.parse("10")).toBe(100);
    expect(s.parse("620")).toBe(620);
  });

  it("валидирует карточку сотрудника агентства", () => {
    const ok = agencyWorkerFormSchema.safeParse({
      name: "Иванов Иван",
      phone: "+7 (926) 111-22-33",
      email: "ivan@example.com",
      city: "Москва",
      homeAddress: "",
      metro: "",
      birthDate: "1995-05-10",
      inn: "770708389300",
      passportSeries: "4512",
      passportNumber: "123456",
      medBookNumber: "",
      hasMedBook: true,
      jumpContractorId: "",
      npdStatus: "ACTIVE",
    });
    expect(ok.success).toBe(true);

    const bad = agencyWorkerFormSchema.safeParse({
      name: "Иванов Иван",
      phone: "123",
      email: "not-an-email",
      city: "Москва",
      homeAddress: "",
      metro: "",
      birthDate: "99-99-9999",
      inn: "",
      passportSeries: "",
      passportNumber: "",
      medBookNumber: "",
      hasMedBook: false,
      jumpContractorId: "",
      npdStatus: "",
    });
    expect(bad.success).toBe(false);
  });
});

describe("Доменные инварианты (Этап 2)", () => {
  beforeEach(resetDb);

  it("ensurePendingClearance переводит REVISION → PENDING, но не трогает APPROVED/REJECTED", async () => {
    const hr = await prisma.user.create({ data: { email: "h@example.com", role: "HR" } });
    const org = await createOrg({ type: "CLIENT", name: "Отель", ownerUserId: hr.id });
    const worker = await prisma.user.create({ data: { email: "w@example.com", role: "WORKER" } });

    await ensurePendingClearance(org.id, worker.id);
    let row = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: org.id, workerId: worker.id } },
    });
    expect(row?.sbStatus).toBe("PENDING");

    await prisma.workerOrgClearance.update({
      where: { orgId_workerId: { orgId: org.id, workerId: worker.id } },
      data: { sbStatus: "REVISION", sbReason: "Нет скана ЛМК" },
    });
    await ensurePendingClearance(org.id, worker.id);
    row = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: org.id, workerId: worker.id } },
    });
    expect(row?.sbStatus).toBe("PENDING");
    expect(row?.sbReason).toBeNull();

    await prisma.workerOrgClearance.update({
      where: { orgId_workerId: { orgId: org.id, workerId: worker.id } },
      data: { sbStatus: "REJECTED", sbReason: "ЧС" },
    });
    await ensurePendingClearance(org.id, worker.id);
    row = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: org.id, workerId: worker.id } },
    });
    expect(row?.sbStatus).toBe("REJECTED");
  });

  it("mergePosition переносит PositionGrade без каскадного удаления тарифной сетки", async () => {
    const hr = await prisma.user.create({ data: { email: "h2@example.com", role: "HR" } });
    const org = await createOrg({ type: "CLIENT", name: "Отель 2", ownerUserId: hr.id });
    const pFrom = await prisma.position.create({ data: { name: "Бармен старый" } });
    const pInto = await prisma.position.create({ data: { name: "Бармен" } });
    await prisma.positionGrade.create({
      data: { orgId: org.id, positionId: pFrom.id, name: "Старший", baseHourlyRate: 700, urgentMultiplier: 1.5 },
    });

    await mergePosition(pFrom.id, pInto.id);

    const grades = await prisma.positionGrade.findMany({ where: { orgId: org.id, positionId: pInto.id } });
    expect(grades).toHaveLength(1);
    expect(grades[0].name).toBe("Старший");
    expect(grades[0].baseHourlyRate).toBe(700);
  });

  it("leaveReview соблюдает попарную слепоту на сменах с headcount > 1", async () => {
    const hr = await prisma.user.create({ data: { email: "h3@example.com", role: "HR" } });
    const org = await createOrg({ type: "CLIENT", name: "Отель 3", ownerUserId: hr.id });
    const w1 = await prisma.user.create({ data: { email: "w1@example.com", role: "WORKER" } });
    const w2 = await prisma.user.create({ data: { email: "w2@example.com", role: "WORKER" } });
    const pos = await prisma.position.create({ data: { name: "Повар" } });
    const shiftEnd = new Date("2026-10-01T20:00:00");
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id, orgId: org.id, positionId: pos.id, title: "Банкет", description: "",
        payment: 5000, address: "Москва", headcount: 2, hiredCount: 2,
        shiftStart: new Date("2026-10-01T10:00:00"), shiftEnd,
      },
    });
    await prisma.application.createMany({
      data: [
        { shiftId: shift.id, workerId: w1.id, status: "HIRED", outcome: "SHOWED" },
        { shiftId: shift.id, workerId: w2.id, status: "HIRED", outcome: "SHOWED" },
      ],
    });

    const now = new Date("2026-10-02T10:00:00");
    expect(await leaveReview(shift.id, w1.id, 5, "Отлично", now)).toBe("OK");
    expect(await leaveReview(shift.id, w2.id, 4, "Норм", now)).toBe("OK");

    // 2 отзыва от разных работников НЕ должны раскрывать слепые отзывы до ответа HR!
    const publishedBeforeHr = await prisma.review.count({
      where: { shiftId: shift.id, publishedAt: { not: null } },
    });
    expect(publishedBeforeHr).toBe(0);

    // HR оценивает w2 — раскрывается ТОЛЬКО пара (HR ↔ w2), отзыв w1 остаётся скрытым
    expect(await leaveReview(shift.id, hr.id, 5, "Молодец", now, w2.id)).toBe("OK");
    const reviews = await prisma.review.findMany({ where: { shiftId: shift.id } });
    const w1Rev = reviews.find((r) => r.authorId === w1.id);
    const w2Rev = reviews.find((r) => r.authorId === w2.id);
    expect(w1Rev?.publishedAt).toBeNull();
    expect(w2Rev?.publishedAt).not.toBeNull();
  });

  it("152-ФЗ: acceptPendingInvites не восстанавливает REVOKED молча при логине", async () => {
    const worker = await prisma.user.create({ data: { email: "revoked@example.com", role: "WORKER" } });
    const owner = await prisma.user.create({ data: { email: "ag@example.com", role: "AGENCY" } });
    const agency = await createOrg({ type: "AGENCY", name: "Агентство", ownerUserId: owner.id });

    await activateRepresentation(worker.id, agency.id);
    await revokeRepresentation(worker.id, agency.id);

    // Агентство переотправляет приглашение после отзыва
    await prisma.agencyInvite.create({
      data: { agencyId: agency.id, email: worker.email, status: "PENDING" },
    });
    await acceptPendingInvites(worker.id, worker.email);

    expect(await isRepresented(worker.id)).toBe(false);
    const rep = await prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId: worker.id, agencyId: agency.id } },
    });
    expect(rep?.status).toBe("PENDING");
  });
});
