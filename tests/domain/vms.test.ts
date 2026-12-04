import { describe, it, expect } from "vitest";
import {
  hasPermission,
  parsePermissions,
  serializePermissions,
  ROLE_PRESETS,
} from "@/lib/domain/permissions";
import {
  isUrgentShift,
  plannedHoursOf,
  effectiveHourlyRate,
  billableHoursOf,
} from "@/lib/domain/vms";

describe("permissions (checkbox RBAC)", () => {
  it("OWNER всегда имеет доступ ко всем разделам, даже при пустом массиве прав", () => {
    expect(hasPermission({ role: "OWNER", permissions: "[]" }, "SECURITY")).toBe(true);
    expect(hasPermission({ role: "OWNER", permissions: "[]" }, "TEAM")).toBe(true);
    expect(hasPermission({ role: "OWNER", permissions: "[]" }, "TIMESHEET")).toBe(true);
  });

  it("сотрудник с галочками видит только отмеченные разделы", () => {
    const serialized = serializePermissions(ROLE_PRESETS.SECURITY.permissions);
    const sbMember = { role: "MANAGER", permissions: serialized };
    expect(hasPermission(sbMember, "SECURITY")).toBe(true);
    expect(hasPermission(sbMember, "TIMESHEET")).toBe(false);
    expect(hasPermission(sbMember, "TEAM")).toBe(false);
  });

  it("отбрасывает неизвестные и битые значения при парсинге", () => {
    expect(parsePermissions('["SHIFTS", "UNKNOWN", 123]')).toEqual(["SHIFTS"]);
    expect(parsePermissions("not-json")).toEqual([]);
  });
});

describe("vms calculations", () => {
  it("помечает смену ближе 72 часов как экстрастафф", () => {
    const now = new Date("2026-10-10T10:00:00Z");
    expect(isUrgentShift(new Date("2026-10-11T10:00:00Z"), now)).toBe(true);
    expect(isUrgentShift(new Date("2026-10-14T10:00:00Z"), now)).toBe(false);
  });

  it("считает плановые часы, ставку и фактические оплачиваемые часы", () => {
    const shift = {
      kind: "HOURLY",
      shiftStart: new Date("2026-10-10T09:00:00Z"),
      shiftEnd: new Date("2026-10-10T20:00:00Z"),
      workHoursPerDay: null,
      hourlyRate: 680,
      payment: 7480,
    };
    expect(plannedHoursOf(shift)).toBe(11);
    expect(effectiveHourlyRate({ quotedHourlyRate: 710 }, shift)).toBe(710);
    expect(effectiveHourlyRate({ quotedHourlyRate: null }, shift)).toBe(680);

    expect(billableHoursOf({ actualMinutes: 630, outcome: "SHOWED" }, shift)).toBe(10.5);
    expect(billableHoursOf({ actualMinutes: 600, outcome: "NO_SHOW" }, shift)).toBe(0);
    expect(billableHoursOf({ actualMinutes: null, outcome: "SHOWED" }, shift)).toBe(11);
  });
});
