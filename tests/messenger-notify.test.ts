import { describe, it, expect } from "vitest";
import {
  signMessengerLinkToken,
  verifyMessengerLinkToken,
} from "@/lib/messenger-notify";
import {
  formatMonthlyReportMessage,
  previousCalendarMonth,
} from "@/lib/domain/monthly-report";
import { daysUntil } from "@/lib/domain/scheduled-alerts";

describe("messenger link tokens", () => {
  it("signs and verifies a compact link token within Telegram 64-byte start limit", () => {
    const userId = "cm1234567890abcdefghijklm";
    const now = 1_750_000_000;
    const token = signMessengerLinkToken(userId, now);
    expect(`link_${token}`.length).toBeLessThanOrEqual(64);
    expect(verifyMessengerLinkToken(token, 3600, now + 60)).toBe(userId);
  });

  it("rejects tampered or expired tokens", () => {
    const userId = "user_abc";
    const now = 1_750_000_000;
    const token = signMessengerLinkToken(userId, now);
    expect(verifyMessengerLinkToken(`${token}x`, 3600, now + 10)).toBeNull();
    expect(verifyMessengerLinkToken(token, 60, now + 120)).toBeNull();
  });
});

describe("monthly HR & supervisor reports", () => {
  it("computes previous calendar month including Jan -> Dec rollover", () => {
    expect(previousCalendarMonth(new Date(2026, 0, 1, 9, 0))).toEqual({
      year: 2025,
      month: 12,
    });
    expect(previousCalendarMonth(new Date(2026, 5, 1, 9, 0))).toEqual({
      year: 2026,
      month: 5,
    });
  });

  it("formats hotel-wide HR report and department-scoped supervisor report", () => {
    const hotelReport = {
      orgId: "org1",
      orgName: "Cosmos Hotel",
      year: 2026,
      month: 11,
      monthLabel: "Ноябрь 2026",
      departmentFilter: null,
      closedShiftsCount: 18,
      workerExitsCount: 42,
      noShowCount: 1,
      totalHours: 462.5,
      subtotal: 254_375,
      totalWithVat: 254_375,
      topDepartments: [
        { name: "Хаускипинг", hours: 280, totalWithVat: 154_000, exits: 26 },
        { name: "Банкеты", hours: 182.5, totalWithVat: 100_375, exits: 16 },
      ],
    };

    const hrMsg = formatMonthlyReportMessage(hotelReport);
    expect(hrMsg.title).toContain("Ноябрь 2026");
    expect(hrMsg.body).toContain("Закрыто смен: 18");
    expect(hrMsg.body).toContain("462.5 ч");
    expect(hrMsg.body).toContain("Хаускипинг");

    const supReport = {
      ...hotelReport,
      departmentFilter: "Хаускипинг",
      closedShiftsCount: 11,
      workerExitsCount: 26,
      noShowCount: 0,
      totalHours: 280,
      subtotal: 154_000,
      totalWithVat: 154_000,
    };

    const supMsg = formatMonthlyReportMessage(supReport, hotelReport);
    expect(supMsg.title).toContain("Хаускипинг");
    expect(supMsg.body).toContain("Закрыто смен: 11");
    expect(supMsg.body).toContain("Всего по отелю «Cosmos Hotel»");
  });

  it("computes remaining days until medbook expiry safely", () => {
    const now = new Date("2026-12-05T08:00:00Z");
    expect(daysUntil(new Date("2026-12-19T08:00:00Z"), now)).toBe(14);
    expect(daysUntil(new Date("2026-12-04T08:00:00Z"), now)).toBe(0);
  });
});
