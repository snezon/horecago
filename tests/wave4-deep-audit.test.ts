import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { canSeeWorkerContacts, canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { canViewWorkerDocuments } from "@/lib/domain/documents";
import { recommendWorkersForShift } from "@/lib/domain/geo-matching";
import { markOutcome } from "@/lib/domain/shift-outcome";
import { detectYandexMimeFromBuffer } from "@/lib/domain/yandex-ocr";
import { verifySameOriginRequest } from "@/lib/csrf";
import { clientIpOf } from "@/lib/rate-limit";
import { issueMessengerLinkToken, linkMessengerByToken } from "@/lib/domain/messenger-link";
import { isSafePushEndpoint } from "@/lib/push";
import { runAutoHire } from "@/lib/domain/auto-hire";
import { generateUpdXml503, parseUpdXml } from "@/lib/domain/diadoc-upd";
import { createOrg } from "@/lib/domain/orgs";
import { activateRepresentation } from "@/lib/domain/representation";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true, deliveryId: "d1" }),
}));

describe("Wave 4 — глубокий аудит безопасности и логики", () => {
  beforeEach(resetDb);

  it("C-3: синтетическая почта MiniApp и неподтверждённый HR не проходят canSeeWorkerContacts / canViewWorkerDocuments", async () => {
    const miniHr = await prisma.user.create({
      data: {
        email: "tg.99999@miniapp.horecago.local",
        role: "HR",
        emailVerifiedAt: new Date(),
      },
    });
    const org = await createOrg({ type: "CLIENT", name: "Фейк отель", ownerUserId: miniHr.id });

    expect(await canSeeWorkerContacts(miniHr.id)).toBe(false);
    expect(await canAccessSensitiveWorkerPii(miniHr.id, org.id)).toBe(false);

    const worker = await prisma.user.create({
      data: { email: "w-c3@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({ data: { userId: worker.id } });
    const pos = await prisma.position.create({ data: { name: "Повар C3" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: miniHr.id,
        orgId: org.id,
        positionId: pos.id,
        title: "Смена",
        description: "",
        payment: 4000,
        address: "Москва",
        headcount: 1,
        shiftStart: new Date("2026-12-20T09:00:00Z"),
        shiftEnd: new Date("2026-12-20T18:00:00Z"),
      },
    });
    await prisma.application.create({ data: { shiftId: shift.id, workerId: worker.id } });

    expect(await canViewWorkerDocuments(miniHr.id, worker.id)).toBe(false);
  });

  it("C-4: recommendWorkersForShift с orgId: null не раскрывает статусы СБ и TOP чужого отеля", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-c4@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель C4", ownerUserId: hr.id });
    const agencyOwner = await prisma.user.create({
      data: { email: "ag-c4@example.com", role: "AGENCY", emailVerifiedAt: new Date() },
    });
    const agency = await createOrg({ type: "AGENCY", name: "Агентство C4", ownerUserId: agencyOwner.id });

    const worker = await prisma.user.create({
      data: { email: "w-c4@example.com", name: "Иван СБ", role: "WORKER" },
    });
    await prisma.workerProfile.create({
      data: { userId: worker.id, city: "Москва", cityKey: "москва", isLookingForWork: true },
    });
    await activateRepresentation(worker.id, agency.id);
    await prisma.workerOrgClearance.create({
      data: { orgId: hotel.id, workerId: worker.id, sbStatus: "APPROVED", listStatus: "TOP" },
    });

    const pos = await prisma.position.create({ data: { name: "Официант C4" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Банкет",
        description: "",
        payment: 4500,
        city: "Москва",
        cityKey: "москва",
        address: "Москва",
        headcount: 2,
        shiftStart: new Date("2026-12-22T10:00:00Z"),
        shiftEnd: new Date("2026-12-22T20:00:00Z"),
      },
    });

    const unaccredited = await recommendWorkersForShift({
      shiftId: shift.id,
      agencyId: agency.id,
      orgId: null,
    });
    expect(unaccredited.agencyCandidates.length).toBe(1);
    expect(unaccredited.agencyCandidates[0]!.sbStatus).toBe("NONE");
    expect(unaccredited.agencyCandidates[0]!.isTop).toBe(false);
  });

  it("C-6: markOutcome(SHOWED) синхронизирует actualMinutes, supervisorConfirmedAt и JUMP_DIRECT READY", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-c6@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель C6", ownerUserId: hr.id });
    const worker = await prisma.user.create({
      data: { email: "w-c6@example.com", role: "WORKER" },
    });
    const pos = await prisma.position.create({ data: { name: "Клинер C6" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Уборка",
        description: "",
        payment: 4000,
        address: "Москва",
        headcount: 1,
        hiredCount: 1,
        shiftStart: new Date("2026-12-01T09:00:00Z"),
        shiftEnd: new Date("2026-12-01T17:00:00Z"),
      },
    });
    const app = await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        status: "HIRED",
        payoutChannel: "JUMP_DIRECT",
        payoutStatus: "PENDING",
      },
    });

    const resNoShow = await markOutcome(app.id, hr.id, "NO_SHOW", new Date("2026-12-02T09:00:00Z"));
    expect(resNoShow).toBe("OK");
    // Коррекция NO_SHOW -> SHOWED должна восстановить плановые минуты (480), а не оставить 0
    const res = await markOutcome(app.id, hr.id, "SHOWED", new Date("2026-12-02T10:00:00Z"));
    expect(res).toBe("OK");
    const updated = await prisma.application.findUnique({ where: { id: app.id } });
    expect(updated?.actualMinutes).toBe(480);
    expect(updated?.supervisorConfirmedAt).not.toBeNull();
    expect(updated?.payoutStatus).toBe("READY");
  });

  it("C-7: detectYandexMimeFromBuffer определяет JPEG/PNG/PDF и отклоняет WEBP/HEIC", () => {
    expect(detectYandexMimeFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("JPEG");
    expect(detectYandexMimeFromBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe("PNG");
    expect(detectYandexMimeFromBuffer(Buffer.from("%PDF-1.7\n"))).toBe("PDF");
    expect(detectYandexMimeFromBuffer(Buffer.from("RIFF1234WEBP"))).toBeNull();
    expect(detectYandexMimeFromBuffer(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
  });

  it("H-1 & M-1: verifySameOriginRequest блокирует cross-site и допускает www-алиас", () => {
    const prev = process.env.APP_URL;
    process.env.APP_URL = "https://horecago.tech";
    try {
      const bad = new Request("https://horecago.tech/api/documents", {
        method: "POST",
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      });
      expect(verifySameOriginRequest(bad)?.status).toBe(403);

      const www = new Request("https://www.horecago.tech/api/documents", {
        method: "POST",
        headers: { origin: "https://www.horecago.tech", "sec-fetch-site": "same-origin" },
      });
      expect(verifySameOriginRequest(www)).toBeNull();
    } finally {
      process.env.APP_URL = prev;
    }
  });

  it("H-2: clientIpOf игнорирует поддельный X-Real-IP при наличии X-Forwarded-For", () => {
    const req = new Request("https://horecago.tech/api/auth/login", {
      headers: {
        "x-real-ip": "1.2.3.4",
        "x-forwarded-for": "9.9.9.9, 203.0.113.55",
      },
    });
    expect(clientIpOf(req)).toBe("203.0.113.55");
  });

  it("H-3: токен привязки мессенджера одноразовый, привязан к платформе и не перезаписывает чужой ID", async () => {
    const user = await prisma.user.create({
      data: { email: "tg-user@example.com", role: "WORKER", emailVerifiedAt: new Date() },
    });
    const token = await issueMessengerLinkToken(user.id, "telegram");
    expect(token).toBeTruthy();

    // Нельзя использовать TG-токен для MAX
    const wrongPlatform = await linkMessengerByToken({
      token: token!,
      platform: "max",
      externalId: "max-1",
    });
    expect(wrongPlatform.ok).toBe(false);

    // Первый раз для telegram проходит
    const ok = await linkMessengerByToken({
      token: token!,
      platform: "telegram",
      externalId: "tg-111",
      username: "user111",
    });
    expect(ok.ok).toBe(true);

    // Повторное использование того же токена отклонено
    const replay = await linkMessengerByToken({
      token: token!,
      platform: "telegram",
      externalId: "tg-222",
    });
    expect(replay.ok).toBe(false);

    // Новый токен НЕ перезаписывает уже привязанный telegramId
    const secondToken = await issueMessengerLinkToken(user.id, "telegram");
    expect(secondToken).toBeTruthy();
    const overwrite = await linkMessengerByToken({
      token: secondToken!,
      platform: "telegram",
      externalId: "tg-333",
    });
    expect(overwrite.ok).toBe(false);
    expect(overwrite.reason).toBe("already_linked");
  });

  it("H-4: isSafePushEndpoint работает по allowlist провайдеров и режет произвольные домены и порты", () => {
    expect(isSafePushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isSafePushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz")).toBe(true);
    expect(isSafePushEndpoint("https://evil-ssrf.example/push")).toBe(false);
    expect(isSafePushEndpoint("https://fcm.googleapis.com:8443/fcm/send/abc")).toBe(false);
    expect(isSafePushEndpoint("https://[::1]/push")).toBe(false);
  });

  it("H-18: runAutoHire пропускает заблокированного СБ топ-кандидата и нанимает следующего", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-h18@example.com", role: "HR", emailVerifiedAt: new Date() },
    });
    const hotel = await createOrg({ type: "CLIENT", name: "Отель H18", ownerUserId: hr.id });
    const pos = await prisma.position.create({ data: { name: "Бармен H18" } });

    const now = new Date("2026-12-10T10:00:00Z");
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Бар",
        description: "",
        payment: 5000,
        address: "Москва",
        headcount: 1,
        autoHire: true,
        autoHireDecideAt: new Date("2026-12-10T09:50:00Z"),
        shiftStart: new Date("2026-12-11T10:00:00Z"),
        shiftEnd: new Date("2026-12-11T18:00:00Z"),
      },
    });

    const blockedWorker = await prisma.user.create({
      data: { email: "w1-h18@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({ data: { userId: blockedWorker.id } });
    await prisma.workerOrgClearance.create({
      data: { orgId: hotel.id, workerId: blockedWorker.id, sbStatus: "REJECTED" },
    });

    const goodWorker = await prisma.user.create({
      data: { email: "w2-h18@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({ data: { userId: goodWorker.id } });

    await prisma.application.create({
      data: { shiftId: shift.id, workerId: blockedWorker.id, createdAt: new Date("2026-12-10T08:00:00Z") },
    });
    const goodApp = await prisma.application.create({
      data: { shiftId: shift.id, workerId: goodWorker.id, createdAt: new Date("2026-12-10T08:05:00Z") },
    });

    const res = await runAutoHire(now);
    expect(res.hired).toEqual([goodApp.id]);
  });

  it("M-19: generateUpdXml503 использует <СвИП> для 12-значного ИНН ИП и <СвЮЛУч> для 10-значного ЮЛ", () => {
    const out = generateUpdXml503({
      docNumber: "101",
      docDate: new Date("2026-12-09T00:00:00Z"),
      periodFrom: new Date("2026-12-01T00:00:00Z"),
      periodTo: new Date("2026-12-09T00:00:00Z"),
      buyer: {
        legalName: "ООО «Отель»",
        inn: "7701234567",
        kpp: "770101001",
      },
      summary: {
        agencyId: "a1",
        agencyName: "ИП Иванов Иван Иванович",
        agencyLegalName: "ИП Иванов Иван Иванович",
        agencyInn: "770123456789",
        agencyKpp: null,
        agencyAddress: null,
        agencyEdoId: null,
        contractNumber: "Д-1",
        contractDate: "01.01.2026",
        vatRate: 0,
        commissionPct: 3,
        paymentDays: 14,
        shiftsCount: 1,
        totalHours: 8,
        subtotal: 4000,
        vatAmount: 0,
        totalWithVat: 4000,
        commissionAmount: 120,
        groupedLines: [
          {
            departmentName: "Кухня",
            serviceName: "Услуги повара",
            hours: 8,
            hourlyRate: 500,
            subtotal: 4000,
            vatAmount: 0,
            totalWithVat: 4000,
          },
        ],
      },
    });
    expect(out.xml).toContain('<СвИП ИННФЛ="770123456789">');
    expect(out.xml).toContain('<СвЮЛУч НаимОрг="ООО «Отель»" ИННЮЛ="7701234567"');
    const parsed = parseUpdXml(out.xml);
    expect(parsed.sellerInn).toBe("770123456789");
    expect(parsed.sellerName).toBe("ИП Иванов Иван Иванович");
    expect(parsed.buyerInn).toBe("7701234567");
  });
});
