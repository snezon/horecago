import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";

describe("поля пароля", () => {
  beforeEach(resetDb);

  it("новый пользователь без пароля и без блокировки", async () => {
    // Существующие входят по ссылке, как и раньше: пароль — дополнение.
    const user = await prisma.user.create({
      data: { email: "w@example.com", role: "WORKER" },
    });
    expect(user.passwordHash).toBeNull();
    expect(user.failedLogins).toBe(0);
    expect(user.lockedUntil).toBeNull();
  });
});
