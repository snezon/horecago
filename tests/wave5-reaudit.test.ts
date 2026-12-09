import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb } from "./helpers/db";
import { verifySameOriginRequest } from "@/lib/csrf";
import {
  issueMessengerLinkToken,
  linkMessengerByToken,
  unlinkMessenger,
} from "@/lib/domain/messenger-link";
import { cleanupExpiredAuthRecords } from "@/lib/domain/scheduled-alerts";
import { releaseHire } from "@/lib/domain/hiring";
import { generateUpdXml503 } from "@/lib/domain/diadoc-upd";
import { mskMonthBounds, mskYmd, parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";
import { createMagicLink } from "@/lib/auth-token";
import { registerWithPassword } from "@/lib/domain/registration";
import { resolveMiniAppUser } from "@/lib/domain/miniapp-auth";
import { isAgencyPlaceholderEmail, isDisallowedPublicEmail } from "@/lib/format";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
}));

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (name: string, value: string) => cookieStore.set(name, value),
    delete: (name: string) => cookieStore.delete(name),
  }),
}));

const { POST: verifyPost } = await import("@/app/auth/verify/route");

describe("Wave 5 — повторный аудит безопасности и логики", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("H-2: verifySameOriginRequest fail-closed без Origin/Referer/Sec-Fetch-Site и пускает same-origin", () => {
    const bare = new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
    });
    const denied = verifySameOriginRequest(bare);
    expect(denied?.status).toBe(403);

    const crossSite = new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(verifySameOriginRequest(crossSite)?.status).toBe(403);

    const sameOriginHeader = new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(verifySameOriginRequest(sameOriginHeader)).toBeNull();

    const matchingOrigin = new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
      headers: { origin: "https://horecago.tech", host: "horecago.tech" },
    });
    expect(verifySameOriginRequest(matchingOrigin)).toBeNull();
  });

  it("C-1: issueMessengerLinkToken отказывает неподтверждённой реальной почте, а LOGIN-verify чистит TG/MAX/push", async () => {
    const preTaken = await prisma.user.create({
      data: {
        email: "victim-tg@hotel.ru",
        role: "HR",
        passwordHash: "attacker-hash",
        emailVerifiedAt: null,
        telegramId: "999111",
        telegramUsername: "attacker_tg",
        maxUserId: "max-999",
        maxUsername: "attacker_max",
      },
    });
    await prisma.pushSubscription.create({
      data: {
        userId: preTaken.id,
        endpoint: "https://fcm.googleapis.com/fcm/send/attacker-sub",
        p256dh: "k1",
        auth: "a1",
      },
    });
    await prisma.messengerLinkToken.create({
      data: {
        token: "stale-tok",
        userId: preTaken.id,
        platform: "telegram",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    // Неподтверждённой реальной почте новый токен привязки не выдаётся
    expect(await issueMessengerLinkToken(preTaken.id, "telegram")).toBeNull();

    // Настоящий владелец почты входит по независимому LOGIN magic-link
    await createMagicLink(preTaken.email, "CLIENT");
    const link = await prisma.magicLink.findFirst({
      where: { email: preTaken.email },
      orderBy: { createdAt: "desc" },
    });
    const fd = new FormData();
    fd.set("token", link!.token);
    const res = await verifyPost(
      new NextRequest("https://horecago.tech/auth/verify", {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin" },
        body: fd,
      }),
    );
    expect(res.status).toBe(303);

    const cleaned = await prisma.user.findUnique({ where: { id: preTaken.id } });
    expect(cleaned?.emailVerifiedAt).not.toBeNull();
    expect(cleaned?.passwordHash).toBeNull();
    expect(cleaned?.telegramId).toBeNull();
    expect(cleaned?.maxUserId).toBeNull();
    expect(await prisma.pushSubscription.count({ where: { userId: preTaken.id } })).toBe(0);
    expect(await prisma.messengerLinkToken.count({ where: { userId: preTaken.id } })).toBe(0);
  });

  it("H-5: unlinkMessenger освобождает привязку, а cleanupExpiredAuthRecords удаляет просроченные токены мессенджера", async () => {
    const user = await prisma.user.create({
      data: {
        email: "verified@hotel.ru",
        role: "WORKER",
        emailVerifiedAt: new Date(),
      },
    });

    const tok1 = await issueMessengerLinkToken(user.id, "telegram");
    expect(tok1).toBeTruthy();
    const res1 = await linkMessengerByToken({
      token: tok1!,
      platform: "telegram",
      externalId: "tg-100",
      username: "old_tg",
    });
    expect(res1.ok).toBe(true);

    // После отвязки можно привязать новый Telegram ID
    await unlinkMessenger(user.id, "telegram");
    const tok2 = await issueMessengerLinkToken(user.id, "telegram");
    const res2 = await linkMessengerByToken({
      token: tok2!,
      platform: "telegram",
      externalId: "tg-200",
      username: "new_tg",
    });
    expect(res2.ok).toBe(true);

    // Просроченные и использованные токены чистятся кроном
    const now = new Date();
    await prisma.messengerLinkToken.create({
      data: {
        token: "expired-msg-tok",
        userId: user.id,
        platform: "max",
        expiresAt: new Date(now.getTime() - 60_000),
      },
    });
    const cleaned = await cleanupExpiredAuthRecords(now);
    expect(cleaned.cleanedMessengerTokens).toBeGreaterThanOrEqual(2);
  });

  it("M-15: releaseHire блокирует снятие найма при payoutStatus === PROCESSING", async () => {
    const hr = await prisma.user.create({
      data: { email: "hr-rel@hotel.ru", role: "HR", emailVerifiedAt: new Date() },
    });
    const worker = await prisma.user.create({
      data: { email: "w-rel@example.com", role: "WORKER", emailVerifiedAt: new Date() },
    });
    const org = await prisma.org.create({
      data: { type: "CLIENT", name: "Отель Релиз" },
    });
    const pos = await prisma.position.create({ data: { name: "Официант" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: org.id,
        positionId: pos.id,
        title: "Банкет",
        description: "Описание",
        address: "Москва",
        payment: 4000,
        headcount: 2,
        hiredCount: 1,
        shiftStart: new Date(Date.now() + 86_400_000),
        shiftEnd: new Date(Date.now() + 86_400_000 + 8 * 3_600_000),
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

    const result = await releaseHire(app.id, hr.id, org.id);
    expect(result).toBe("LOCKED");
  });

  it("H-15: УПД XML для ИП (12-значный ИНН) не подставляет фиктивный КПП /000000000 в НаимЭконСубСост", () => {
    const { xml } = generateUpdXml503({
      docNumber: "101",
      docDate: new Date("2026-10-15T12:00:00+03:00"),
      periodFrom: new Date("2026-10-01T00:00:00+03:00"),
      periodTo: new Date("2026-10-15T23:59:59+03:00"),
      buyer: { legalName: "ООО Отель", inn: "7701234567", kpp: "770101001" },
      summary: {
        agencyId: "ag1",
        agencyName: "ИП Иванов Иван Иванович",
        agencyLegalName: "ИП Иванов Иван Иванович",
        agencyInn: "770123456789",
        agencyKpp: null,
        agencyEdoId: null,
        agencyAddress: null,
        contractNumber: "12",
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
            hourlyRate: 500,
            hours: 8,
            subtotal: 4000,
            vatAmount: 0,
            totalWithVat: 4000,
          },
        ],
      },
    });
    expect(xml).toContain('НаимЭконСубСост="ИП Иванов Иван Иванович, ИНН 770123456789"');
    expect(xml).not.toContain("770123456789/000000000");
  });

  it("H-15: МСК-хелперы дают строго границы +03:00 независимо от локального часового пояса", () => {
    const start = parseMskDateStart("2026-10-01");
    const end = parseMskDateEnd("2026-10-31");
    expect(start?.toISOString()).toBe("2026-09-30T21:00:00.000Z");
    expect(end?.toISOString()).toBe("2026-10-31T20:59:59.999Z");
    expect(mskYmd(start!)).toBe("2026-10-01");
    expect(mskYmd(end!)).toBe("2026-10-31");
    const bounds = mskMonthBounds(2026, 9);
    expect(bounds.firstYmd).toBe("2026-10-01");
    expect(bounds.lastYmd).toBe("2026-10-31");
    // Несуществующие календарные даты (например, 31 февраля) не должны сдвигаться на март
    expect(parseMskDateStart("2026-02-31")).toBeNull();
    expect(parseMskDateEnd("2026-02-31")).toBeNull();
  });

  it("Wave 6 H-1: публичная регистрация отклоняет .local и невалидные email, а resolveMiniAppUser чистит пре-захваченный passwordHash/сессии", async () => {
    expect(isDisallowedPublicEmail("tg.123@miniapp.horecago.local")).toBe(true);
    expect(isDisallowedPublicEmail("bot@any.local")).toBe(true);
    expect(isDisallowedPublicEmail("not-an-email")).toBe(true);
    expect(isDisallowedPublicEmail("user@hotel.ru")).toBe(false);

    const blocked = await registerWithPassword(
      "tg.777888@miniapp.horecago.local",
      "strongpass123",
      "WORKER",
    );
    expect(blocked).toEqual({ ok: false, reason: "BAD_EMAIL" });

    // Даже если pre-takeover запись уже существует в БД — resolveMiniAppUser сбрасывает её пароль и сессии
    const preTaken = await prisma.user.create({
      data: {
        email: "tg.777888@miniapp.horecago.local",
        role: "WORKER",
        passwordHash: "attacker-hash",
      },
    });
    await prisma.session.create({
      data: {
        token: "attacker-miniapp-sess",
        userId: preTaken.id,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const resolved = await resolveMiniAppUser({
      platform: "telegram",
      payload: {
        id: "777888",
        username: "real_victim",
        firstName: "Виктория",
        lastName: "",
        fullName: "Виктория",
        startParam: null,
        authDate: Math.floor(Date.now() / 1000),
      },
    });
    expect(resolved.userId).toBe(preTaken.id);
    const fresh = await prisma.user.findUnique({ where: { id: preTaken.id } });
    expect(fresh?.passwordHash).toBeNull();
    expect(fresh?.telegramId).toBe("777888");
    expect(await prisma.session.findUnique({ where: { token: "attacker-miniapp-sess" } })).toBeNull();
  });

  it("Wave 6 H-2: isAgencyPlaceholderEmail различает агентскую заглушку и живого MiniApp-пользователя", () => {
    expect(isAgencyPlaceholderEmail("worker-abc@agency.horecago.local")).toBe(true);
    expect(isAgencyPlaceholderEmail("tg.12345@miniapp.horecago.local")).toBe(false);
    expect(isAgencyPlaceholderEmail("real@hotel.ru")).toBe(false);
  });
});
