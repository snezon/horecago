import { describe, it, expect, beforeEach, vi } from "vitest";
import path from "path";
import { NextRequest } from "next/server";
import { prisma, resetDb } from "./helpers/db";
import { createOrg } from "@/lib/domain/orgs";
import { hireApplication } from "@/lib/domain/hiring";
import { buildHotelTimesheet, plannedHoursOf } from "@/lib/domain/vms";
import { leaveReview } from "@/lib/domain/reviews";
import { resubmitRevisionClearances } from "@/lib/domain/clearances";
import { notifySecurityRejectedToAgency } from "@/lib/domain/operational-alerts";
import { getUserWorkspaces } from "@/lib/domain/workspace";
import { getUploadsDir } from "@/lib/uploads";
import { appOrigin } from "@/lib/app-url";
import { runCandidateVerification } from "@/lib/domain/verification";
import { sanitizeMetroInput } from "@/lib/domain/metro-input";
import { parseUpdXml, reconcileUpdWithTimesheet } from "@/lib/domain/diadoc-upd";
import { canViewWorkerDocuments } from "@/lib/domain/documents";
import { loadAgencyWorkersRoster } from "@/lib/services/agency-workers";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (name: string, value: string) => cookieStore.set(name, value),
    delete: (name: string) => cookieStore.delete(name),
  }),
}));

describe("Wave 8 — объединённый аудит безопасности, финансов, UX и рантайма", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("FIN-1 & FIN-2: hireApplication блокирует подмену ставки (RATE_CHANGED) и замораживает снапшот НДС/комиссии", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-fin@hotel.ru", role: "HR", emailVerifiedAt: new Date() },
    });
    const agencyOwner = await prisma.user.create({
      data: { email: "ag-fin@agency.ru", role: "AGENCY", emailVerifiedAt: new Date() },
    });
    const worker = await prisma.user.create({
      data: { email: "w-fin@worker.ru", role: "WORKER", name: "Иван Петров" },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель Снапшот", ownerUserId: hr.id });
    const agency = await createOrg({ type: "AGENCY", name: "Агентство Плюс", ownerUserId: agencyOwner.id });
    const dept = await prisma.department.create({ data: { orgId: hotel.id, name: "Банкеты" } });
    const pos = await prisma.position.create({ data: { name: "Официант" } });

    await prisma.hotelAgencyLink.create({
      data: {
        clientOrgId: hotel.id,
        agencyOrgId: agency.id,
        vatRate: 20,
        commissionPct: 5,
        active: true,
      },
    });

    const start = new Date(Date.now() + 2 * 3_600_000);
    const end = new Date(start.getTime() + 10 * 3_600_000);
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        departmentId: dept.id,
        positionId: pos.id,
        title: "Официант на ужин",
        description: "Зал",
        payment: 5000,
        hourlyRate: 500,
        shiftStart: start,
        shiftEnd: end,
        address: "Москва",
        headcount: 2,
      },
    });

    const app = await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        agencyId: agency.id,
        quotedHourlyRate: 900, // агентство успело поднять ставку с 550 до 900
        initiator: "AGENCY",
        status: "PENDING",
        payoutChannel: "AGENCY",
      },
    });

    // HR нажимал «Подтвердить», видя 550 ₽/ч -> защита от bait-and-switch
    const mismatch = await hireApplication(app.id, hr.id, hotel.id, {
      expectedQuotedHourlyRate: 550,
    });
    expect(mismatch).toBe("RATE_CHANGED");

    // После обновления страницы HR видит актуальную 900 ₽/ч и подтверждает
    const hired = await hireApplication(app.id, hr.id, hotel.id, {
      expectedQuotedHourlyRate: 900,
    });
    expect(hired).toBe("HIRED");

    // Подтверждаем отработку 10 часов
    await prisma.application.update({
      where: { id: app.id },
      data: { actualMinutes: 600, outcome: "SHOWED", supervisorConfirmedAt: new Date() },
    });

    // Ретроактивно обнуляем комиссию и НДС в договоре + меняем ставку смены
    await prisma.hotelAgencyLink.update({
      where: { clientOrgId_agencyOrgId: { clientOrgId: hotel.id, agencyOrgId: agency.id } },
      data: { vatRate: 0, commissionPct: 0 },
    });
    await prisma.shift.update({
      where: { id: shift.id },
      data: { hourlyRate: 100, payment: 1000 },
    });

    // Табель обязан использовать замороженный снапшот (900 ₽/ч, НДС 20%, комиссия 5%)
    const ts = await buildHotelTimesheet({
      orgId: hotel.id,
      from: new Date(start.getTime() - 3_600_000),
      to: new Date(end.getTime() + 3_600_000),
    });
    expect(ts.details).toHaveLength(1);
    expect(ts.details[0].hourlyRate).toBe(900);
    expect(ts.details[0].vatRate).toBe(20);
    expect(ts.details[0].commissionPct).toBe(5);
    expect(ts.details[0].subtotal).toBe(9000);
    expect(ts.details[0].vatAmount).toBe(1800);
    expect(ts.details[0].commissionAmount).toBe(450);
  });

  it("FIN-3: запрещает самонайм участника отеля и самоотзыв (authorId === subjectId)", async () => {
    const hr = await prisma.user.create({
      data: { email: "self-hr@hotel.ru", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель Самонайм", ownerUserId: hr.id });
    const pos = await prisma.position.create({ data: { name: "Бармен" } });

    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Бармен",
        description: "Бар",
        payment: 4000,
        shiftStart: new Date(Date.now() - 10 * 3_600_000),
        shiftEnd: new Date(Date.now() - 2 * 3_600_000),
        address: "Москва",
        headcount: 1,
      },
    });
    const selfApp = await prisma.application.create({
      data: { shiftId: shift.id, workerId: hr.id, initiator: "WORKER", status: "PENDING" },
    });

    expect(await hireApplication(selfApp.id, hr.id, hotel.id)).toBe("SELF_HIRE");

    // Даже если запись оказалась HIRED+SHOWED в БД, leaveReview блокирует самоотзыв
    await prisma.application.update({
      where: { id: selfApp.id },
      data: { status: "HIRED", outcome: "SHOWED" },
    });
    expect(await leaveReview(shift.id, hr.id, 5, "Самоотзыв")).toBe("NOT_PARTICIPANT");
  });

  it("FIN-6: plannedHoursOf для суточной смены без workHoursPerDay берёт 12 ч/сутки, а не 24 ч/сутки", () => {
    const start = new Date("2026-07-01T09:00:00Z");
    const end = new Date("2026-07-04T09:00:00Z"); // 3 суток
    expect(plannedHoursOf({ kind: "DAILY", shiftStart: start, shiftEnd: end, workHoursPerDay: null })).toBe(36);
    expect(plannedHoursOf({ kind: "DAILY", shiftStart: start, shiftEnd: end, workHoursPerDay: 10 })).toBe(30);
  });

  it("UX-1: возврат СБ из REVISION в PENDING при обновлении и уведомление прямого самозанятого (но не при REJECTED)", async () => {
    const hr = await prisma.user.create({
      data: { email: "sb-hr@hotel.ru", role: "HR", emailVerifiedAt: new Date() },
    });
    const worker = await prisma.user.create({
      data: { email: "direct-w@worker.ru", role: "WORKER", name: "Анна Прямая" },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель СБ", ownerUserId: hr.id });
    const pos = await prisma.position.create({ data: { name: "Горничная" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Горничная",
        description: "Номера",
        payment: 3500,
        shiftStart: new Date(Date.now() + 86_400_000),
        shiftEnd: new Date(Date.now() + 86_400_000 + 8 * 3_600_000),
        address: "Москва",
      },
    });
    await prisma.application.create({
      data: { shiftId: shift.id, workerId: worker.id, initiator: "WORKER", status: "PENDING" },
    });
    await prisma.workerOrgClearance.create({
      data: {
        orgId: hotel.id,
        workerId: worker.id,
        sbStatus: "REVISION",
        sbReason: "Нечёткий скан паспорта",
        listStatus: "NONE",
      },
    });

    // При REVISION прямой самозанятый получает уведомление
    const sentRev = await notifySecurityRejectedToAgency({
      orgId: hotel.id,
      orgName: hotel.name,
      workerId: worker.id,
      decision: "REVISION",
      reason: "Нечёткий скан паспорта",
    });
    expect(sentRev).toBe(1);

    // При финальном REJECTED прямой работник НЕ уведомляется
    const sentRej = await notifySecurityRejectedToAgency({
      orgId: hotel.id,
      orgName: hotel.name,
      workerId: worker.id,
      decision: "REJECTED",
      reason: "Финальный блок",
    });
    expect(sentRej).toBe(0);

    // После обновления профиля/скана статус REVISION автоматически возвращается в PENDING
    const resetCount = await resubmitRevisionClearances(worker.id);
    expect(resetCount).toBe(1);
    const updated = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: hotel.id, workerId: worker.id } },
    });
    expect(updated?.sbStatus).toBe("PENDING");
    expect(updated?.sbReason).toBeNull();
  });

  it("UX-4: WorkspaceSwitcher не помечает «Личный кабинет» активным для HR без организаций", async () => {
    const hrNoOrg = await prisma.user.create({
      data: { email: "lonely-hr@hotel.ru", role: "HR" },
    });
    const ws = await getUserWorkspaces(hrNoOrg.id, "HR", null);
    const personal = ws.workspaces.find((w) => w.orgId === null);
    expect(personal).toBeDefined();
    expect(personal?.active).toBe(false);
  });

  it("SEC-1 & UX-3: /auth/verify понижает предсозданную Representation(ACTIVE) при LOGIN и сбрасывает пароль при PASSWORD_RESET", async () => {
    const { POST } = await import("@/app/auth/verify/route");
    const agencyOwner = await prisma.user.create({
      data: { email: "owner-s1@ag.ru", role: "AGENCY", emailVerifiedAt: new Date() },
    });
    const agency = await createOrg({ type: "AGENCY", name: "Агентство S1", ownerUserId: agencyOwner.id });

    // Агентство предсоздало пользователя с чужим реальным email и сразу ACTIVE
    const victim = await prisma.user.create({
      data: { email: "real-victim@mail.ru", role: "WORKER", emailVerifiedAt: null },
    });
    await prisma.representation.create({
      data: { workerId: victim.id, agencyId: agency.id, status: "ACTIVE", activatedAt: new Date() },
    });
    await prisma.magicLink.create({
      data: {
        email: victim.email,
        token: "tok-sec1-login",
        purpose: "LOGIN",
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    const loginForm = new FormData();
    loginForm.set("token", "tok-sec1-login");
    const loginRes = await POST(
      new NextRequest("http://localhost:3100/auth/verify", {
        method: "POST",
        headers: { origin: "http://localhost:3100" },
        body: loginForm,
      }),
    );
    expect(loginRes.status).toBe(303);
    const repAfterLogin = await prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId: victim.id, agencyId: agency.id } },
    });
    expect(repAfterLogin?.status).toBe("PENDING");
    expect(repAfterLogin?.activatedAt).toBeNull();

    // Теперь проверяем UX-3 PASSWORD_RESET: сбрасывает passwordHash и lockedUntil
    await prisma.user.update({
      where: { id: victim.id },
      data: {
        passwordHash: "fake-hash",
        failedLogins: 5,
        lockedUntil: new Date(Date.now() + 600_000),
      },
    });
    await prisma.magicLink.create({
      data: {
        email: victim.email,
        token: "tok-ux3-reset",
        purpose: "PASSWORD_RESET",
        targetUserId: victim.id,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const resetForm = new FormData();
    resetForm.set("token", "tok-ux3-reset");
    const resetRes = await POST(
      new NextRequest("http://localhost:3100/auth/verify", {
        method: "POST",
        headers: { origin: "http://localhost:3100" },
        body: resetForm,
      }),
    );
    expect(resetRes.status).toBe(303);
    expect(resetRes.headers.get("location")).toContain("/profile?password=reset_ready");
    const afterReset = await prisma.user.findUnique({ where: { id: victim.id } });
    expect(afterReset?.passwordHash).toBeNull();
    expect(afterReset?.failedLogins).toBe(0);
    expect(afterReset?.lockedUntil).toBeNull();
  });

  it("AI-1, AI-5, AI-14: пустые env-переменные откатываются к дефолтам, СБ не врёт про API МВД, метро чистит 'М.' в верхнем регистре", async () => {
    const prevUploads = process.env.UPLOADS_DIR;
    const prevAppUrl = process.env.APP_URL;
    const prevVerifKey = process.env.VERIFICATION_API_KEY;
    try {
      process.env.UPLOADS_DIR = "";
      process.env.APP_URL = "";
      expect(getUploadsDir()).toBe(path.join(process.cwd(), "uploads"));
      expect(appOrigin()).toBe("http://localhost:3100");

      process.env.VERIFICATION_API_KEY = "dummy-key";
      const hr = await prisma.user.create({ data: { email: "v-hr@hotel.ru", role: "HR" } });
      const worker = await prisma.user.create({
        data: { email: "v-w@worker.ru", role: "WORKER", name: "Пётр Сидоров" },
      });
      await prisma.workerProfile.create({
        data: { userId: worker.id, passportSeries: "4512", passportNumber: "123456" },
      });
      const org = await createOrg({ type: "CLIENT", name: "Отель Невериф", ownerUserId: hr.id });
      const check = await runCandidateVerification({
        workerId: worker.id,
        orgId: org.id,
        checkedById: hr.id,
      });
      expect(check.detailsJson ?? "").not.toContain("передан в API МВД");

      expect(sanitizeMetroInput("М. Тверская, Метро Арбатская")).toEqual(["Тверская", "Арбатская"]);
    } finally {
      if (prevUploads === undefined) delete process.env.UPLOADS_DIR;
      else process.env.UPLOADS_DIR = prevUploads;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevVerifKey === undefined) delete process.env.VERIFICATION_API_KEY;
      else process.env.VERIFICATION_API_KEY = prevVerifKey;
    }
  });

  it("Wave 8.1 (FIN-10, FIN-11, UX-3, SEC-4, SEC-7): CANCELLED вне биллинга, строгий УПД 0.00/НалСт, GET PASSWORD_RESET, маскировка PENDING и 152-ФЗ гейт документов", async () => {
    // 1. FIN-11: явный 0.00 в <ВсегоОпл> не подменяется суммой строк, а несовпадение НалСт даёт DISCREPANCY
    const updZero = parseUpdXml(`
      <Файл><Документ>
        <СвСчФакт НомерДок='1' ДатаДок='01.12.2026'/>
        <СвПрод><СвЮЛУч НаимОрг="Агентство" ИННЮЛ="7700000001"/></СвПрод>
        <СвПокуп><СвЮЛУч НаимОрг="Отель" ИННЮЛ="7700000002"/></СвПокуп>
        <СведТов НомСтр="1" НаимТов="Банкеты — Услуги персонала" НаимЕдИзм="ч" КолТов="10" ЦенаТов="500" СтТовБезНДС="5000" НалСт="20%" СтТовУчНал="5000"/>
        <ВсегоОпл СтТовБезНДСВсего="0.00" СтТовУчНалВсего="0.00"/>
      </Документ></Файл>
    `);
    expect(updZero.docNumber).toBe("1");
    expect(updZero.subtotal).toBe(0);
    expect(updZero.totalWithVat).toBe(0);

    const rec = reconcileUpdWithTimesheet(
      { ...updZero, subtotal: 5000, totalWithVat: 5000 },
      [
        {
          agencyId: "ag1",
          agencyName: "Агентство",
          agencyLegalName: "Агентство",
          agencyInn: "7700000001",
          agencyKpp: null,
          agencyEdoId: null,
          agencyAddress: null,
          contractNumber: null,
          contractDate: null,
          vatRate: 0, // в системе 0%, а в УПД НалСт="20%"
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
              departmentName: "Банкеты",
              serviceName: "Услуги персонала",
              hourlyRate: 500,
              hours: 10,
              subtotal: 5000,
              vatAmount: 0,
              totalWithVat: 5000,
            },
          ],
        },
      ],
      "7700000002",
    );
    expect(rec.status).toBe("DISCREPANCY");

    // 2. UX-3: GET /auth/verify показывает «Сброс пароля» для PASSWORD_RESET
    const { GET } = await import("@/app/auth/verify/route");
    await prisma.magicLink.create({
      data: {
        email: "reset-copy@hotel.ru",
        token: "tok-reset-get-copy",
        purpose: "PASSWORD_RESET",
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const getRes = await GET(new NextRequest("http://localhost:3100/auth/verify?token=tok-reset-get-copy"));
    const html = await getRes.text();
    expect(html).toContain("Сброс пароля");
    expect(html).toContain("Сбросить пароль");

    // 3. SEC-7 + SEC-4 + FIN-10: проверка 152-ФЗ для документов агентства, маскировки PENDING и исключения CANCELLED из табеля
    const unverifiedAgUser = await prisma.user.create({
      data: { email: "unver-ag@ag.ru", role: "AGENCY", emailVerifiedAt: null },
    });
    const agOrg = await createOrg({ type: "AGENCY", name: "Агентство Новое", ownerUserId: unverifiedAgUser.id });
    const worker = await prisma.user.create({
      data: { email: "w-mask@mail.ru", role: "WORKER", name: "Иван Петрович Сидоров", phone: "+79261234567" },
    });
    await prisma.representation.create({
      data: { workerId: worker.id, agencyId: agOrg.id, status: "ACTIVE", activatedAt: new Date() },
    });
    // Неверифицированный сотрудник неверифицированного агентства НЕ видит сканы (SEC-7)
    expect(await canViewWorkerDocuments(unverifiedAgUser.id, worker.id)).toBe(false);
    await prisma.user.update({ where: { id: unverifiedAgUser.id }, data: { emailVerifiedAt: new Date() } });
    expect(await canViewWorkerDocuments(unverifiedAgUser.id, worker.id)).toBe(true);

    // Маскировка ФИО в PENDING-запросе (SEC-4)
    const pendingWorker = await prisma.user.create({
      data: { email: "w-pend@mail.ru", role: "WORKER", name: "Мария Соколова", phone: "+79269998877" },
    });
    await prisma.representation.create({
      data: { workerId: pendingWorker.id, agencyId: agOrg.id, status: "PENDING" },
    });
    const roster = await loadAgencyWorkersRoster(agOrg.id);
    const pendRow = roster.pendingRequests.find((r) => r.workerId === pendingWorker.id);
    expect(pendRow?.name).toBe("Мария С.");

    // FIN-10: CANCELLED смены исключены из buildHotelTimesheet
    const hr = await prisma.user.create({ data: { email: "hr-canc@hotel.ru", role: "HR", emailVerifiedAt: new Date() } });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель Отмена", ownerUserId: hr.id });
    const pos = await prisma.position.create({ data: { name: "Повар" } });
    const sStart = new Date(Date.now() - 5 * 3_600_000);
    const sEnd = new Date(Date.now() - 1 * 3_600_000);
    const cancelledShift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Отменённая смена",
        description: "Тест",
        payment: 4000,
        hourlyRate: 500,
        shiftStart: sStart,
        shiftEnd: sEnd,
        address: "Москва",
        status: "CANCELLED",
      },
    });
    await prisma.application.create({
      data: {
        shiftId: cancelledShift.id,
        workerId: worker.id,
        status: "HIRED",
        outcome: "SHOWED",
        actualMinutes: 240,
      },
    });
    const ts = await buildHotelTimesheet({
      orgId: hotel.id,
      from: new Date(sStart.getTime() - 3_600_000),
      to: new Date(sEnd.getTime() + 3_600_000),
    });
    expect(ts.details).toHaveLength(0);
  });
});
