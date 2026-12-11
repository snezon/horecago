import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetDb } from "../helpers/db";
import {
  requestAdminOtp,
  signAdminSessionToken,
  verifyAdminOtp,
  verifyAdminSessionToken,
} from "@/lib/admin-auth";

describe("Standalone Telegram OTP admin auth (/admin)", () => {
  const prevAdmins = process.env.ADMIN_EMAILS;

  beforeEach(async () => {
    await resetDb();
    process.env.ADMIN_EMAILS = "snezon@ya.ru,snezon@gmail.com";
  });

  afterEach(() => {
    process.env.ADMIN_EMAILS = prevAdmins;
  });

  it("rejects non-admin emails without calling Telegram", async () => {
    let called = false;
    const res = await requestAdminOtp("random@hotel.ru", {
      sendTelegram: async () => {
        called = true;
        return { ok: true };
      },
    });
    expect(res.ok).toBe(false);
    expect(called).toBe(false);
  });

  it("sends 6-digit OTP to Telegram, verifies it once, and signs valid admin session token", async () => {
    let sentText = "";
    const req = await requestAdminOtp("snezon@ya.ru", {
      sendTelegram: async (text) => {
        sentText = text;
        return { ok: true };
      },
    });
    expect(req.ok).toBe(true);
    const match = sentText.match(/\b(\d{6})\b/);
    expect(match).not.toBeNull();
    const code = match![1]!;

    // Неверный код не проходит
    const wrong = await verifyAdminOtp("snezon@ya.ru", "000000");
    expect(wrong.ok).toBe(false);

    // Верный код проходит
    const verified = await verifyAdminOtp("snezon@ya.ru", code);
    expect(verified).toEqual({ ok: true, email: "snezon@ya.ru" });

    // Повторное использование того же кода запрещено
    const replay = await verifyAdminOtp("snezon@ya.ru", code);
    expect(replay.ok).toBe(false);

    // Подписанный токен сессии валиден и отбрасывает подделку
    const token = signAdminSessionToken("snezon@ya.ru");
    const parsed = verifyAdminSessionToken(token);
    expect(parsed?.email).toBe("snezon@ya.ru");
    expect(verifyAdminSessionToken(token + "tamper")).toBeNull();
  });
});
