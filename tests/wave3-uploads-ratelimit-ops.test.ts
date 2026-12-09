import { describe, it, expect } from "vitest";
import { matchesFileMagic, isValidScanBuffer } from "@/lib/file-magic";
import { isSafePushEndpoint } from "@/lib/push";
import { clientIpOf } from "@/lib/rate-limit";
import { previousCalendarMonth } from "@/lib/domain/monthly-report";

describe("Волна 3 — magic bytes загрузок, IPv6 SSRF, rate-limit IP и МСК-границы", () => {
  it("matchesFileMagic проверяет реальные сигнатуры PDF/JPEG/PNG и отклоняет подмены", () => {
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj", "ascii");
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const svgDisguised = Buffer.from("<svg onload=alert(1)>", "utf-8");

    expect(matchesFileMagic(pdf, ".pdf")).toBe(true);
    expect(matchesFileMagic(jpg, ".jpg")).toBe(true);
    expect(matchesFileMagic(png, ".png")).toBe(true);
    expect(matchesFileMagic(svgDisguised, ".jpg")).toBe(false);
    expect(matchesFileMagic(svgDisguised, ".pdf")).toBe(false);
    expect(isValidScanBuffer(svgDisguised)).toBe(false);
    expect(isValidScanBuffer(jpg)).toBe(true);
  });

  it("isSafePushEndpoint блокирует IPv6 [::1], ULA/link-local и приватные адреса", () => {
    expect(isSafePushEndpoint("https://[::1]/push")).toBe(false);
    expect(isSafePushEndpoint("https://[fc00::1]/push")).toBe(false);
    expect(isSafePushEndpoint("https://[fe80::1]/push")).toBe(false);
    expect(isSafePushEndpoint("https://[::ffff:127.0.0.1]/push")).toBe(false);
    expect(isSafePushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isSafePushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isSafePushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
  });

  it("clientIpOf предпочитает правый хоп X-Forwarded-For (и x-real-ip только при TRUST_X_REAL_IP=1)", () => {
    const reqSpoofed = new Request("http://localhost:3100/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" },
    });
    expect(clientIpOf(reqSpoofed)).toBe("5.6.7.8");

    const reqReal = new Request("http://localhost:3100/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "9.9.9.9" },
    });
    expect(clientIpOf(reqReal)).toBe("1.2.3.4");
  });

  it("previousCalendarMonth считает по МСК (UTC+3), а не по UTC-часам сервера", () => {
    // 2026-12-31 22:30 UTC == 2027-01-01 01:30 MSK -> прошлый месяц уже Декабрь 2026!
    const mskJan1 = new Date("2026-12-31T22:30:00Z");
    expect(previousCalendarMonth(mskJan1)).toEqual({ year: 2026, month: 12 });
  });
});
