import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true, deliveryId: "d1" }),
}));

const { registerWithPassword, canResendVerification } = await import(
  "@/lib/domain/registration"
);

const NOW = new Date(2026, 8, 21, 12, 0);

describe("registerWithPassword", () => {
  beforeEach(resetDb);

  it("заводит пользователя с паролем, ролью и неподтверждённой почтой", async () => {
    const result = await registerWithPassword("Hotel@Example.com ", "хорошийпароль", "CLIENT", NOW);

    expect(result.ok).toBe(true);
    const user = await prisma.user.findUnique({ where: { email: "hotel@example.com" } });
    expect(user!.role).toBe("HR");
    expect(user!.passwordHash).not.toBeNull();
    expect(user!.emailVerifiedAt).toBeNull();
  });

  it("шлёт письмо-подтверждение — это та же магическая ссылка", async () => {
    await registerWithPassword("w@example.com", "хорошийпароль", "WORKER", NOW);
    expect(await prisma.magicLink.count({ where: { email: "w@example.com" } })).toBe(1);
  });

  it("на занятый адрес второго аккаунта не создаёт и о нём не сообщает", async () => {
    // Разный ответ показывал бы, какие адреса заведены.
    await prisma.user.create({ data: { email: "taken@example.com", role: "WORKER" } });

    const result = await registerWithPassword("taken@example.com", "хорошийпароль", "WORKER", NOW);

    expect(result).toEqual({ ok: true, userId: null });
    expect(await prisma.user.count({ where: { email: "taken@example.com" } })).toBe(1);
    expect(await prisma.magicLink.count({ where: { email: "taken@example.com" } })).toBe(1);
  });

  it("короткий пароль не принимается", async () => {
    const result = await registerWithPassword("s@example.com", "семьбук", "WORKER", NOW);
    expect(result).toEqual({ ok: false, reason: "TOO_SHORT" });
    expect(await prisma.user.count()).toBe(0);
  });

  it("без внятной роли не регистрирует", async () => {
    const result = await registerWithPassword("r@example.com", "хорошийпароль", "", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_ROLE" });
  });
});

describe("canResendVerification", () => {
  beforeEach(resetDb);

  it("первая отправка разрешена", async () => {
    expect(await canResendVerification("new@example.com", NOW)).toBe(true);
  });

  it("чаще раза в минуту нельзя", async () => {
    // Иначе кнопка превращается в средство заваливать чужой ящик.
    await prisma.magicLink.create({
      data: {
        email: "spam@example.com", token: "t1", expiresAt: new Date(NOW.getTime() + 3600_000),
        createdAt: new Date(NOW.getTime() - 30_000),
      },
    });
    expect(await canResendVerification("spam@example.com", NOW)).toBe(false);
  });

  it("через минуту снова можно", async () => {
    await prisma.magicLink.create({
      data: {
        email: "ok@example.com", token: "t2", expiresAt: new Date(NOW.getTime() + 3600_000),
        createdAt: new Date(NOW.getTime() - 61_000),
      },
    });
    expect(await canResendVerification("ok@example.com", NOW)).toBe(true);
  });
});
