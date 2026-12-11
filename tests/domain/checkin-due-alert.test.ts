import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { resetDb } from "../helpers/db";
import { runShiftAlerts } from "@/lib/domain/scheduled-alerts";

describe("CHECKIN_DUE email alert when hired shift starts", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("sends CHECKIN_DUE notification to hotel OWNER and SUPERVISOR once when shift starts", async () => {
    const now = new Date("2026-12-11T10:00:00Z");
    const pos = await prisma.position.create({ data: { name: "Горничная" } });
    const owner = await prisma.user.create({
      data: { email: "owner@hotel.test", role: "HR", name: "Управляющий" },
    });
    const supervisor = await prisma.user.create({
      data: { email: "sup@hotel.test", role: "HR", name: "Супервайзер" },
    });
    const worker = await prisma.user.create({
      data: { email: "worker@test.ru", role: "WORKER", name: "Анна Петрова" },
    });
    const org = await prisma.org.create({
      data: { name: "Отель Тест", type: "CLIENT" },
    });
    await prisma.membership.createMany({
      data: [
        { userId: owner.id, orgId: org.id, role: "OWNER", permissions: "[]" },
        { userId: supervisor.id, orgId: org.id, role: "SUPERVISOR", permissions: '["CHECKIN"]' },
      ],
    });
    const shift = await prisma.shift.create({
      data: {
        title: "Утренняя уборка",
        description: "Тест",
        address: "Москва",
        kind: "HOURLY",
        shiftStart: new Date(now.getTime() + 5 * 60_000), // через 5 минут
        shiftEnd: new Date(now.getTime() + 4 * 3_600_000),
        payment: 4000,
        hourlyRate: 1000,
        headcount: 1,
        hiredCount: 1,
        status: "CLOSED",
        positionId: pos.id,
        hrId: owner.id,
        orgId: org.id,
      },
    });
    await prisma.application.create({
      data: {
        shiftId: shift.id,
        workerId: worker.id,
        status: "HIRED",
      },
    });

    const firstRun = await runShiftAlerts(now);
    expect(firstRun.checkinDueSent).toBe(2);

    const notifs = await prisma.notification.findMany({ where: { kind: "CHECKIN_DUE" } });
    expect(notifs).toHaveLength(2);
    expect(notifs[0]!.title).toContain("Отметьте приход персонала");
    expect(notifs[0]!.body).toContain("Анна Петрова");

    // Повторный запуск крона не дублирует письмо
    const secondRun = await runShiftAlerts(new Date(now.getTime() + 10 * 60_000));
    expect(secondRun.checkinDueSent).toBe(0);
  });
});
