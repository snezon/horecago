import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password";

describe("хеширование пароля", () => {
  it("правильный пароль проходит проверку", async () => {
    const stored = await hashPassword("верный-пароль");
    expect(await verifyPassword("верный-пароль", stored)).toBe(true);
  });

  it("неправильный не проходит", async () => {
    const stored = await hashPassword("верный-пароль");
    expect(await verifyPassword("другой-пароль", stored)).toBe(false);
  });

  it("два одинаковых пароля дают разные хеши", async () => {
    // Соль на каждый пароль: иначе одинаковые пароли видны по одинаковым хешам.
    const a = await hashPassword("одинаковый");
    const b = await hashPassword("одинаковый");
    expect(a).not.toBe(b);
    expect(await verifyPassword("одинаковый", a)).toBe(true);
    expect(await verifyPassword("одинаковый", b)).toBe(true);
  });

  it("без сохранённого хеша проверка не проходит", async () => {
    expect(await verifyPassword("любой", null)).toBe(false);
  });

  it("испорченный хеш не роняет проверку", async () => {
    expect(await verifyPassword("любой", "мусор")).toBe(false);
    expect(await verifyPassword("любой", "scrypt$нехекс$нехекс")).toBe(false);
  });
});
