import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/messenger-notify", () => ({
  sendMessengerNotification: vi.fn().mockImplementation(async (target: { telegramId?: string | null; maxUserId?: string | null }) => ({
    telegram: Boolean(target.telegramId),
    max: Boolean(target.maxUserId),
  })),
}));

const { sendEmail } = await import("@/lib/email");
const { sendMessengerNotification } = await import("@/lib/messenger-notify");
const { notifyCandidatesAboutNewShift } = await import("@/lib/domain/new-shift-alerts");

const mockedEmail = vi.mocked(sendEmail);
const mockedMessenger = vi.mocked(sendMessengerNotification);

const NOW = new Date("2026-12-20T09:00:00+03:00");
const SHIFT_START = new Date("2026-12-21T10:00:00+03:00");
const SHIFT_END = new Date("2026-12-21T20:00:00+03:00");

async function setupBase() {
  const waiter = await prisma.position.create({ data: { name: "Официант" } });
  const cook = await prisma.position.create({ data: { name: "Повар" } });

  const hr = await prisma.user.create({
    data: { email: "hr@hotel.ru", role: "HR", name: "HR Отеля" },
  });
  const hotel = await prisma.org.create({
    data: { name: "Отель Метрополь", type: "CLIENT", city: "Москва", cityKey: "москва" },
  });
  await prisma.membership.create({
    data: { userId: hr.id, orgId: hotel.id, role: "OWNER" },
  });

  const agency = await prisma.org.create({
    data: { name: "Смена Про Агентство", type: "AGENCY", city: "Москва", cityKey: "москва" },
  });

  return { waiter, cook, hr, hotel, agency };
}

async function createWorker(opts: {
  email: string;
  name: string;
  telegramId?: string | null;
  cityKey?: string | null;
  positionId?: number;
  hasMedBook?: boolean;
  notifyNewShifts?: boolean;
  isLookingForWork?: boolean;
  agencyId?: string;
}) {
  const user = await prisma.user.create({
    data: {
      email: opts.email,
      role: "WORKER",
      name: opts.name,
      telegramId: opts.telegramId ?? null,
      workerProfile: {
        create: {
          city: opts.cityKey === "санкт-петербург" ? "Санкт-Петербург" : opts.cityKey ? "Москва" : null,
          cityKey: opts.cityKey ?? null,
          hasMedBook: opts.hasMedBook ?? true,
          notifyNewShifts: opts.notifyNewShifts ?? true,
          isLookingForWork: opts.isLookingForWork ?? true,
          ...(opts.positionId
            ? { skills: { create: { positionId: opts.positionId, grade: "MIDDLE" } } }
            : {}),
        },
      },
    },
  });

  if (opts.agencyId) {
    await prisma.representation.create({
      data: { workerId: user.id, agencyId: opts.agencyId, status: "ACTIVE" },
    });
  }

  return user;
}

describe("notifyCandidatesAboutNewShift", () => {
  beforeEach(async () => {
    await resetDb();
    mockedEmail.mockClear();
    mockedMessenger.mockClear();
  });

  it("уведомляет прямых кандидатов и кандидатов агентств на PUBLIC-смену по Email и Telegram, отсеивая неподходящих", async () => {
    const { waiter, cook, hr, hotel, agency } = await setupBase();

    const directMatch = await createWorker({
      email: "direct@example.com",
      name: "Данил Прямой",
      telegramId: "tg-1001",
      cityKey: "москва",
      positionId: waiter.id,
    });
    const agencyMatch = await createWorker({
      email: "agency-w@example.com",
      name: "Алина Агентская",
      telegramId: "tg-1002",
      cityKey: "москва",
      positionId: waiter.id,
      agencyId: agency.id,
    });
    const agencyPlaceholder = await createWorker({
      email: "worker-123@agency.horecago.local",
      name: "Пустышка Без Контактов",
      cityKey: "москва",
      positionId: waiter.id,
      agencyId: agency.id,
    });
    const wrongCity = await createWorker({
      email: "spb@example.com",
      name: "Питерский Официант",
      cityKey: "санкт-петербург",
      positionId: waiter.id,
    });
    const wrongSkill = await createWorker({
      email: "cook@example.com",
      name: "Повар",
      cityKey: "москва",
      positionId: cook.id,
    });
    const muted = await createWorker({
      email: "muted@example.com",
      name: "Отключил Рассылку",
      cityKey: "москва",
      positionId: waiter.id,
      notifyNewShifts: false,
    });
    const noMedBook = await createWorker({
      email: "nomed@example.com",
      name: "Без Медкнижки",
      cityKey: "москва",
      positionId: waiter.id,
      hasMedBook: false,
    });
    const blocked = await createWorker({
      email: "blocked@example.com",
      name: "Блок СБ",
      cityKey: "москва",
      positionId: waiter.id,
    });
    await prisma.workerOrgClearance.create({
      data: { orgId: hotel.id, workerId: blocked.id, sbStatus: "REJECTED" },
    });

    const busy = await createWorker({
      email: "busy@example.com",
      name: "Занятый Официант",
      cityKey: "москва",
      positionId: waiter.id,
    });
    const otherShift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: waiter.id,
        title: "Другая смена",
        description: "Занятость",
        payment: 4000,
        address: "Москва",
        shiftStart: new Date("2026-12-21T12:00:00+03:00"),
        shiftEnd: new Date("2026-12-21T18:00:00+03:00"),
        status: "OPEN",
      },
    });
    await prisma.application.create({
      data: { shiftId: otherShift.id, workerId: busy.id, status: "HIRED" },
    });

    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: waiter.id,
        title: "Официант на шведскую линию",
        description: "Обслуживание гостей",
        payment: 5000,
        hourlyRate: 500,
        address: "Театральный проезд, 2",
        city: "Москва",
        cityKey: "москва",
        requireMedBook: true,
        headcount: 3,
        shiftStart: SHIFT_START,
        shiftEnd: SHIFT_END,
        visibility: "PUBLIC",
        status: "OPEN",
      },
    });

    const res = await notifyCandidatesAboutNewShift(shift.id, { now: NOW });

    expect(res.matched).toBe(2);
    expect(res.sent).toBe(2);
    expect(res.emailed).toBe(2);
    expect(res.telegram).toBe(2);
    expect(res.directCandidatesNotified).toBe(1);
    expect(res.agencyCandidatesNotified).toBe(1);

    const notifiedUsers = (
      await prisma.notification.findMany({ where: { kind: "NEW_SHIFT_VACANCY" } })
    ).map((n) => n.userId);
    expect(notifiedUsers).toHaveLength(2);
    expect(notifiedUsers).toContain(directMatch.id);
    expect(notifiedUsers).toContain(agencyMatch.id);
    expect(notifiedUsers).not.toContain(agencyPlaceholder.id);
    expect(notifiedUsers).not.toContain(wrongCity.id);
    expect(notifiedUsers).not.toContain(wrongSkill.id);
    expect(notifiedUsers).not.toContain(muted.id);
    expect(notifiedUsers).not.toContain(noMedBook.id);
    expect(notifiedUsers).not.toContain(blocked.id);
    expect(notifiedUsers).not.toContain(busy.id);

    // Повторный вызов по той же смене идемпотентен (без дублей)
    const repeat = await notifyCandidatesAboutNewShift(shift.id, { now: NOW });
    expect(repeat.sent).toBe(0);
    expect(mockedEmail).toHaveBeenCalledTimes(2);
    expect(mockedMessenger).toHaveBeenCalledTimes(2);
  });

  it("на AGENCIES_ONLY-смену уведомляет только кандидатов агентств и упоминает координатора", async () => {
    const { waiter, hr, hotel, agency } = await setupBase();

    await createWorker({
      email: "direct@example.com",
      name: "Прямой",
      cityKey: "москва",
      positionId: waiter.id,
    });
    const agencyWorker = await createWorker({
      email: "ag-worker@example.com",
      name: "Агентский",
      telegramId: "tg-2001",
      cityKey: "москва",
      positionId: waiter.id,
      agencyId: agency.id,
    });

    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: waiter.id,
        title: "Банкетный официант",
        description: "Закрытая смена",
        payment: 6000,
        hourlyRate: 600,
        address: "Москва",
        city: "Москва",
        cityKey: "москва",
        headcount: 2,
        shiftStart: SHIFT_START,
        shiftEnd: SHIFT_END,
        visibility: "AGENCIES_ONLY",
        status: "OPEN",
      },
    });

    const res = await notifyCandidatesAboutNewShift(shift.id, { now: NOW });
    expect(res.sent).toBe(1);
    expect(res.directCandidatesNotified).toBe(0);
    expect(res.agencyCandidatesNotified).toBe(1);

    const saved = await prisma.notification.findFirst({ where: { userId: agencyWorker.id } });
    expect(saved?.body).toContain("Смена Про Агентство");
    expect(saved?.url).toBe(`/shift/${shift.id}`);
  });

  it("соблюдает суточный анти-спам лимит уведомлений на одного кандидата", async () => {
    const { waiter, hr, hotel } = await setupBase();

    const worker = await createWorker({
      email: "capped@example.com",
      name: "Лимит",
      cityKey: "москва",
      positionId: waiter.id,
    });

    // Создаём 2 свежих уведомления о новых сменах за последние сутки
    await prisma.notification.createMany({
      data: [
        {
          userId: worker.id,
          kind: "NEW_SHIFT_VACANCY",
          title: "Смена 1",
          body: "1",
          url: "/shift/1",
          createdAt: new Date(NOW.getTime() - 2 * 3_600_000),
        },
        {
          userId: worker.id,
          kind: "NEW_SHIFT_VACANCY",
          title: "Смена 2",
          body: "2",
          url: "/shift/2",
          createdAt: new Date(NOW.getTime() - 1 * 3_600_000),
        },
      ],
    });

    const shift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        orgId: hotel.id,
        positionId: waiter.id,
        title: "Официант #3",
        description: "Третья смена",
        payment: 4500,
        address: "Москва",
        city: "Москва",
        cityKey: "москва",
        headcount: 1,
        shiftStart: SHIFT_START,
        shiftEnd: SHIFT_END,
        visibility: "PUBLIC",
        status: "OPEN",
      },
    });

    const res = await notifyCandidatesAboutNewShift(shift.id, {
      now: NOW,
      maxPerWorker24h: 2,
    });
    expect(res.matched).toBe(0);
    expect(res.sent).toBe(0);
  });
});
