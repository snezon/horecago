import { describe, it, expect } from "vitest";
import { checkRateLimit } from "@/lib/rate-limit";
import { initialsOf, normalizePhone, parseCoord } from "@/lib/format";

describe("Security rate limiter & shared formatters", () => {
  it("blocks requests exceeding max within window", () => {
    const key = `test-rl-${Date.now()}`;
    expect(checkRateLimit({ key, windowMs: 60_000, max: 2 }).allowed).toBe(true);
    expect(checkRateLimit({ key, windowMs: 60_000, max: 2 }).allowed).toBe(true);
    const blocked = checkRateLimit({ key, windowMs: 60_000, max: 2 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("formats initials, phones, and coordinates consistently", () => {
    expect(initialsOf("Мария Козлова")).toBe("МК");
    expect(initialsOf("Анна")).toBe("АН");
    expect(initialsOf("")).toBe("??");
    expect(normalizePhone("+7 (999) 123-45-67")).toBe("+79991234567");
    expect(parseCoord("55.8226")).toBe(55.8226);
    expect(parseCoord("")).toBeNull();
    expect(parseCoord("0")).toBeNull();
  });
});
