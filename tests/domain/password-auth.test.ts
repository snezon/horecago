import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import {
  attemptPasswordLogin,
  setPassword,
  removePassword,
  MAX_FAILED_LOGINS,
} from "@/lib/domain/password-auth";

const NOW = new Date(2026, 8, 21, 12, 0);

async function userWithPassword(email: string, password: string) {
  const user = await prisma.user.create({ data: { email, role: "WORKER" } });
  await setPassword(user.id, password, null);
  return user;
}

describe("attemptPasswordLogin", () => {
  beforeEach(resetDb);

  it("верный пароль пускает", async () => {
    const user = await userWithPassword("w@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("w@example.com", "хорошийпароль", NOW);
    expect(result).toEqual({ ok: true, userId: user.id });
  });

  it("почта сравнивается без учёта регистра и пробелов", async () => {
    await userWithPassword("w2@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("  W2@Example.com ", "хорошийпароль", NOW);
    expect(result.ok).toBe(true);
  });

  it("неверный пароль не пускает", async () => {
    await userWithPassword("w3@example.com", "хорошийпароль");
    const result = await attemptPasswordLogin("w3@example.com", "другой", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("у кого пароля нет — не пускает ни с чем", async () => {
    await prisma.user.create({ data: { email: "nopass@example.com", role: "WORKER" } });
    const result = await attemptPasswordLogin("nopass@example.com", "", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("несуществующий адрес отвечает тем же, что и неверный пароль", async () => {
    // Разные ответы показывали бы, какие адреса заведены.
    const result = await attemptPasswordLogin("нет@example.com", "любой", NOW);
    expect(result).toEqual({ ok: false, reason: "BAD_CREDENTIALS" });
  });

  it("пять неудач запирают вход даже с верным паролем", async () => {
    await userWithPassword("brute@example.com", "хорошийпароль");
    for (let i = 0; i < MAX_FAILED_LOGINS; i += 1) {
      await attemptPasswordLogin("brute@example.com", "мимо", NOW);
    }

    const result = await attemptPasswordLogin("brute@example.com", "хорошийпароль", NOW);

    expect(result).toEqual({ ok: false, reason: "LOCKED" });
  });

  it("после истечения блокировки снова пускает", async () => {
    await userWithPassword("unlock@example.com", "хорошийпароль");
    for (let i = 0; i < MAX_FAILED_LOGINS; i += 1) {
      await attemptPasswordLogin("unlock@example.com", "мимо", NOW);
    }

    const later = new Date(NOW.getTime() + 16 * 60_000);
    const result = await attemptPasswordLogin("unlock@example.com", "хорошийпароль", later);

    expect(result.ok).toBe(true);
  });

  it("успешный вход обнуляет счётчик", async () => {
    const user = await userWithPassword("reset@example.com", "хорошийпароль");
    await attemptPasswordLogin("reset@example.com", "мимо", NOW);
    await attemptPasswordLogin("reset@example.com", "хорошийпароль", NOW);

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.failedLogins).toBe(0);
    expect(after!.lockedUntil).toBeNull();
  });
});

describe("setPassword", () => {
  beforeEach(resetDb);

  it("короткий пароль не принимается", async () => {
    const user = await prisma.user.create({ data: { email: "s@example.com", role: "WORKER" } });
    expect(await setPassword(user.id, "короткий", null)).toBe("OK");
    expect(await setPassword(user.id, "семьбук", "короткий")).toBe("TOO_SHORT");
  });

  it("смена требует верный текущий пароль", async () => {
    // Сессия может быть чужой: на общем компьютере в подсобке её не закрывают.
    const user = await userWithPassword("c@example.com", "старыйпароль");
    expect(await setPassword(user.id, "новыйпароль", "не тот")).toBe("WRONG_CURRENT");
    expect(await setPassword(user.id, "новыйпароль", "старыйпароль")).toBe("OK");
    expect((await attemptPasswordLogin("c@example.com", "новыйпароль", NOW)).ok).toBe(true);
  });
});

describe("removePassword", () => {
  beforeEach(resetDb);

  it("снимает пароль, вход остаётся по ссылке", async () => {
    const user = await userWithPassword("r@example.com", "хорошийпароль");

    expect(await removePassword(user.id, "хорошийпароль")).toBe("OK");

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.passwordHash).toBeNull();
  });

  it("без верного текущего пароля не снимает", async () => {
    const user = await userWithPassword("r2@example.com", "хорошийпароль");
    expect(await removePassword(user.id, "мимо")).toBe("WRONG_CURRENT");
  });
});
