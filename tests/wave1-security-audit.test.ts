import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { normalizePhone, isSyntheticEmail } from "@/lib/format";
import { verifySameOriginJson } from "@/lib/csrf";
import { canAccessDepartment } from "@/lib/domain/permissions";
import { verifyMiniAppInitData } from "@/lib/domain/miniapp-auth";
import { markOutcome } from "@/lib/domain/shift-outcome";
import { leaveReview } from "@/lib/domain/reviews";
import crypto from "crypto";

describe("Волна 1 — инварианты безопасности, 152-ФЗ и RBAC", () => {
  beforeEach(resetDb);

  it("normalizePhone приводит все российские форматы к каноническому E.164", () => {
    expect(normalizePhone("+7 (926) 123-45-67")).toBe("+79261234567");
    expect(normalizePhone("8 (926) 123-45-67")).toBe("+79261234567");
    expect(normalizePhone("89261234567")).toBe("+79261234567");
    expect(normalizePhone("79261234567")).toBe("+79261234567");
    expect(normalizePhone("9261234567")).toBe("+79261234567");
    expect(normalizePhone("")).toBe("");
  });

  it("isSyntheticEmail распознаёт внутренние синтетические домены", () => {
    expect(isSyntheticEmail("w.79261234567@agency.horecago.local")).toBe(true);
    expect(isSyntheticEmail("tg.12345@miniapp.horecago.local")).toBe(true);
    expect(isSyntheticEmail("real@ya.ru")).toBe(false);
  });

  it("verifySameOriginJson отклоняет text/plain, cross-site и чужой Origin", () => {
    const reqText = new Request("http://localhost:3100/api/auth/miniapp", {
      method: "POST",
      headers: { "content-type": "text/plain" },
    });
    expect(verifySameOriginJson(reqText)?.status).toBe(415);

    const reqCross = new Request("http://localhost:3100/api/auth/miniapp", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
    });
    expect(verifySameOriginJson(reqCross)?.status).toBe(403);

    const reqEvilOrigin = new Request("http://localhost:3100/api/auth/miniapp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
    });
    expect(verifySameOriginJson(reqEvilOrigin)?.status).toBe(403);

    const reqOk = new Request("http://localhost:3100/api/auth/miniapp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3100",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(verifySameOriginJson(reqOk)).toBeNull();
  });

  it("verifyMiniAppInitData отклоняет будущие метки времени (>60с) и просроченные (>1ч)", () => {
    const botToken = "test-bot-token";
    const sign = (authDate: number) => {
      const user = JSON.stringify({ id: 123, first_name: "Test" });
      const entries = [
        ["auth_date", String(authDate)],
        ["user", user],
      ].sort(([a], [b]) => a.localeCompare(b));
      const checkStr = entries.map(([k, v]) => `${k}=${v}`).join("\n");
      const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
      const hash = crypto.createHmac("sha256", secret).update(checkStr).digest("hex");
      const p = new URLSearchParams(entries);
      p.set("hash", hash);
      return p.toString();
    };
    const now = 1_700_000_000;
    expect(verifyMiniAppInitData(sign(now + 300), botToken, 3600, now).ok).toBe(false);
    expect(verifyMiniAppInitData(sign(now - 7200), botToken, 3600, now).ok).toBe(false);
    expect(verifyMiniAppInitData(sign(now - 10), botToken, 3600, now).ok).toBe(true);
  });

  it("canAccessDepartment ограничивает SUPERVISOR своей службой (без права AGENCIES)", () => {
    const supCtx = {
      membership: {
        userId: "u1",
        orgId: "o1",
        role: "SUPERVISOR",
        permissions: ["CHECKIN" as const],
        department: "Хаускипинг",
      },
      can: (p: string) => p === "CHECKIN",
    };
    expect(canAccessDepartment(supCtx, "Хаускипинг")).toBe(true);
    expect(canAccessDepartment(supCtx, "хаускипинг")).toBe(true);
    expect(canAccessDepartment(supCtx, "Кухня")).toBe(false);
    expect(canAccessDepartment(supCtx, null)).toBe(false);
  });

  it("markOutcome и leaveReview не пускают сотрудника агентства, даже если он указан в shift.hrId", async () => {
    const agencyUser = await prisma.user.create({
      data: { email: "ag@example.com", role: "AGENCY" },
    });
    const worker = await prisma.user.create({
      data: { email: "w@example.com", role: "WORKER" },
    });
    const hotel = await prisma.org.create({
      data: { name: "Отель А", type: "CLIENT" },
    });
    const pos = await prisma.position.create({ data: { name: "Официант" } });
    const shift = await prisma.shift.create({
      data: {
        hrId: agencyUser.id,
        orgId: hotel.id,
        positionId: pos.id,
        title: "Смена",
        description: "",
        address: "Москва",
        payment: 3000,
        shiftStart: new Date("2026-10-01T08:00:00Z"),
        shiftEnd: new Date("2026-10-01T16:00:00Z"),
      },
    });
    const app = await prisma.application.create({
      data: { shiftId: shift.id, workerId: worker.id, status: "HIRED" },
    });

    const outcomeRes = await markOutcome(
      app.id,
      agencyUser.id,
      "SHOWED",
      new Date("2026-10-01T18:00:00Z"),
    );
    expect(outcomeRes).toBe("NOT_OWNER");

    await prisma.application.update({
      where: { id: app.id },
      data: { outcome: "SHOWED" },
    });
    const reviewRes = await leaveReview(
      shift.id,
      agencyUser.id,
      5,
      "Отлично",
      new Date("2026-10-01T18:00:00Z"),
      worker.id,
    );
    expect(reviewRes).toBe("NOT_PARTICIPANT");
  });
});
