import { describe, it, expect } from "vitest";
import {
  resolveSignupTarget,
  userRoleFor,
  isBlankAccount,
  resolveRoleChange,
} from "@/lib/domain/signup";

describe("resolveSignupTarget", () => {
  it("нового работника ведёт на онбординг работника", () => {
    const target = resolveSignupTarget(
      { role: "WORKER", agencyId: null },
      true,
    );
    expect(target).toBe("/onboarding/worker");
  });

  it("новое агентство ведёт на онбординг агентства", () => {
    const target = resolveSignupTarget(
      { role: "AGENCY", agencyId: null },
      true,
    );
    expect(target).toBe("/onboarding/agency");
  });

  it("нового заказчика ведёт на онбординг заказчика", () => {
    const target = resolveSignupTarget({ role: "CLIENT", agencyId: null }, true);
    expect(target).toBe("/onboarding/hr");
  });

  it("работника по приглашению агентства ведёт на онбординг работника", () => {
    const target = resolveSignupTarget(
      { role: "WORKER", agencyId: "agency-1" },
      true,
    );
    expect(target).toBe("/onboarding/worker");
  });

  it("вернувшегося пользователя ведёт на главную", () => {
    const target = resolveSignupTarget(
      { role: "WORKER", agencyId: null },
      false,
    );
    expect(target).toBe("/");
  });

  it("ссылку без роли считает входом существующего пользователя", () => {
    const target = resolveSignupTarget({ role: null, agencyId: null }, false);
    expect(target).toBe("/");
  });
});

describe("userRoleFor", () => {
  it("заказчика из ссылки называет ролью HR", () => {
    expect(userRoleFor("CLIENT")).toBe("HR");
    expect(userRoleFor("HR")).toBe("HR");
  });

  it("агентство и работника оставляет как есть", () => {
    expect(userRoleFor("AGENCY")).toBe("AGENCY");
    expect(userRoleFor("WORKER")).toBe("WORKER");
  });

  it("ссылку без роли считает работником", () => {
    expect(userRoleFor(null)).toBe("WORKER");
  });
});

const BLANK = {
  hasHrProfile: false,
  hasWorkerProfile: false,
  membershipCount: 0,
  representationCount: 0,
};

describe("isBlankAccount", () => {
  it("аккаунт без профилей, членств и представлений считает пустым", () => {
    expect(isBlankAccount(BLANK)).toBe(true);
  });

  it("любой заполненный признак делает аккаунт непустым", () => {
    expect(isBlankAccount({ ...BLANK, hasWorkerProfile: true })).toBe(false);
    expect(isBlankAccount({ ...BLANK, hasHrProfile: true })).toBe(false);
    expect(isBlankAccount({ ...BLANK, membershipCount: 1 })).toBe(false);
    expect(isBlankAccount({ ...BLANK, representationCount: 1 })).toBe(false);
  });
});

describe("resolveRoleChange", () => {
  it("пустому аккаунту даёт роль из ссылки", () => {
    expect(resolveRoleChange("WORKER", "CLIENT", true)).toBe("HR");
  });

  it("заполненный аккаунт не трогает", () => {
    expect(resolveRoleChange("WORKER", "CLIENT", false)).toBeNull();
  });

  it("молчит, когда роль в ссылке та же самая", () => {
    expect(resolveRoleChange("HR", "CLIENT", true)).toBeNull();
    expect(resolveRoleChange("WORKER", "WORKER", true)).toBeNull();
  });

  it("ссылку без роли за сигнал не считает", () => {
    // Иначе вход по приглашению сделал бы заказчика работником:
    // "нет роли" в createMagicLink и "WORKER" — разные вещи.
    expect(resolveRoleChange("HR", null, true)).toBeNull();
  });
});
