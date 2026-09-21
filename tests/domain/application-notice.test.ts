import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

// Письма об отклике раньше не существовало вовсе: заказчик узнавал о новом
// кандидате, только если сам заходил на сайт.
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { sendEmail } = await import("@/lib/email");
const { notifyNewApplication } = await import("@/lib/domain/application-notice");
const mockedSend = vi.mocked(sendEmail);

async function makeApplication(status = "PENDING") {
  const hr = await prisma.user.create({
    data: { email: "hotel@example.com", role: "HR", name: "Отель Клин" },
  });
  const worker = await prisma.user.create({
    data: { email: "worker@example.com", role: "WORKER", name: "Иван Петров" },
  });
  const position = await prisma.position.create({ data: { name: "Официант" } });
  const shift = await prisma.shift.create({
    data: {
      hrId: hr.id,
      positionId: position.id,
      title: "Официант на банкет",
      description: "Банкет на 40 человек",
      payment: 4500,
      address: "Клин, отель",
      shiftStart: new Date(2026, 8, 23, 9),
      shiftEnd: new Date(2026, 8, 23, 21),
    },
  });
  const application = await prisma.application.create({
    data: { shiftId: shift.id, workerId: worker.id, status },
  });
  return { hr, worker, shift, application };
}

describe("notifyNewApplication", () => {
  beforeEach(async () => {
    await resetDb();
    mockedSend.mockClear();
  });

  it("пишет заказчику уведомление и называет смену и кандидата", async () => {
    const { hr, application } = await makeApplication();

    const ok = await notifyNewApplication(application.id);

    expect(ok).toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: hr.id } });
    expect(n!.kind).toBe("NEW_APPLICATION");
    expect(n!.title).toContain("Официант на банкет");
    expect(n!.body).toContain("Иван Петров");
    // Письмо по-прежнему уходит — оно теперь собирается той же точкой.
    expect(mockedSend).toHaveBeenCalledOnce();
    expect(mockedSend.mock.calls[0]![0]).toBe("hotel@example.com");
  });

  it("если человек уже нанят автоматически — говорит об этом, а не зовёт смотреть отклик", async () => {
    const { hr, application } = await makeApplication("HIRED");

    await notifyNewApplication(application.id);

    const n = await prisma.notification.findFirst({ where: { userId: hr.id } });
    expect(n!.body).toContain("автоматически");
  });

  it("несуществующий отклик уведомлений не порождает", async () => {
    expect(await notifyNewApplication("нет-такого")).toBe(false);
    expect(await prisma.notification.count()).toBe(0);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});
