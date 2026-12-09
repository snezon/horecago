import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { recordPiiAccess } from "@/lib/audit";
import { runCronTask, isCronTaskRunning } from "@/lib/cron-runner";
import { GET as healthGET } from "@/app/api/health/route";
import { cleanupExpiredAuthRecords } from "@/lib/domain/scheduled-alerts";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/lib/push", () => ({
  sendPushToUser: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/lib/messenger-notify", () => ({
  sendMessengerNotification: vi.fn().mockResolvedValue({ telegram: false, max: false }),
}));

const { notify } = await import("@/lib/domain/notify");

describe("Этап 4 — аудит ПДн, крон-лок, healthcheck и дедупликация", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("recordPiiAccess сохраняет запись в PiiAuditLog", async () => {
    await recordPiiAccess({
      actorUserId: "actor-1",
      targetWorkerId: "worker-1",
      orgId: "org-1",
      action: "VIEW_DOCUMENT",
      resource: "passport.jpg",
      ip: "127.0.0.1",
    });

    const rows = await prisma.piiAuditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorUserId: "actor-1",
      targetWorkerId: "worker-1",
      orgId: "org-1",
      action: "VIEW_DOCUMENT",
      resource: "passport.jpg",
      ip: "127.0.0.1",
    });
  });

  it("runCronTask защищает от параллельного наложения и освобождает лок после ошибки", async () => {
    let releaseFirst!: () => void;
    const blocker = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstPromise = runCronTask("test-job", async () => {
      await blocker;
      return { ok: true, done: 1 };
    });

    expect(isCronTaskRunning("test-job")).toBe(true);

    const overlapRes = await runCronTask("test-job", async () => ({ ok: true }));
    expect(overlapRes.status).toBe(409);
    expect(await overlapRes.json()).toMatchObject({
      skipped: true,
      reason: "already_running",
      task: "test-job",
    });

    releaseFirst();
    const firstRes = await firstPromise;
    expect(firstRes.status).toBe(200);
    expect(await firstRes.json()).toEqual({ ok: true, done: 1 });
    expect(isCronTaskRunning("test-job")).toBe(false);

    // Ошибка внутри крона -> 500 и освобождение лока
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failRes = await runCronTask("test-job", async () => {
        throw new Error("boom");
      });
      expect(failRes.status).toBe(500);
      expect(await failRes.json()).toEqual({ error: "cron_failed", task: "test-job" });
      expect(isCronTaskRunning("test-job")).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("GET /api/health возвращает 200 и статус БД/uploads", async () => {
    const res = await healthGET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({
      status: "ok",
      db: "ok",
    });
    expect(["ok", "missing"]).toContain(json.uploadsDir);
    expect(typeof json.latencyMs).toBe("number");
    expect(typeof json.uptimeSec).toBe("number");
  });

  it("notify с dedupeKey идемпотентен и не создаёт дубликатов", async () => {
    const user = await prisma.user.create({
      data: { email: "hr-multi@example.com", role: "HR", name: "HR" },
    });

    const first = await notify(user.id, {
      kind: "MORNING_DIGEST",
      title: "Утро отель А",
      body: "Тело",
      url: "/hr/checkin",
      skipEmail: true,
      dedupeKey: `MORNING_DIGEST:${user.id}:org-a:2026-12-07`,
    });
    const dup = await notify(user.id, {
      kind: "MORNING_DIGEST",
      title: "Утро отель А (повтор)",
      body: "Тело",
      url: "/hr/checkin",
      skipEmail: true,
      dedupeKey: `MORNING_DIGEST:${user.id}:org-a:2026-12-07`,
    });
    const secondHotel = await notify(user.id, {
      kind: "MORNING_DIGEST",
      title: "Утро отель Б",
      body: "Тело",
      url: "/hr/checkin",
      skipEmail: true,
      dedupeKey: `MORNING_DIGEST:${user.id}:org-b:2026-12-07`,
    });

    expect(first.saved).toBe(true);
    expect(dup.saved).toBe(false);
    expect(secondHotel.saved).toBe(true);

    const count = await prisma.notification.count({ where: { userId: user.id } });
    expect(count).toBe(2);
  });

  it("cleanupExpiredAuthRecords чистит просроченные сессии и старые magic-ссылки, не трогая свежие", async () => {
    const user = await prisma.user.create({
      data: { email: "cleanup@example.com", role: "WORKER" },
    });
    const now = new Date("2026-12-07T12:00:00Z");

    await prisma.session.createMany({
      data: [
        { token: "expired-sess", userId: user.id, expiresAt: new Date(now.getTime() - 60_000) },
        { token: "active-sess", userId: user.id, expiresAt: new Date(now.getTime() + 60_000) },
      ],
    });
    await prisma.magicLink.createMany({
      data: [
        {
          token: "old-magic",
          email: user.email,
          expiresAt: new Date(now.getTime() - 8 * 86_400_000),
        },
        {
          token: "recent-magic",
          email: user.email,
          expiresAt: new Date(now.getTime() - 1 * 86_400_000),
        },
      ],
    });

    const cleaned = await cleanupExpiredAuthRecords(now);
    expect(cleaned).toEqual({
      cleanedSessions: 1,
      cleanedMagicLinks: 1,
      cleanedMessengerTokens: 0,
    });

    expect(await prisma.session.findUnique({ where: { token: "active-sess" } })).not.toBeNull();
    expect(await prisma.magicLink.findUnique({ where: { token: "recent-magic" } })).not.toBeNull();
  });
});
