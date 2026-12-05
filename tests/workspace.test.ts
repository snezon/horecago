import { describe, it, expect } from "vitest";
import { generateJoinCode, normalizeJoinCode } from "@/lib/domain/workspace";

describe("Multi-org join codes", () => {
  it("generates readable transliterated org join codes", () => {
    const code = generateJoinCode("Космос Отель");
    expect(code).toMatch(/^KOSMOS-\d{4}$/);

    const code2 = generateJoinCode("СтаффПро");
    expect(code2).toMatch(/^STAFFP-\d{4}$/);
  });

  it("normalizes user-typed codes cleanly", () => {
    expect(normalizeJoinCode("  cosmos-4821 ")).toBe("COSMOS-4821");
    expect(normalizeJoinCode("staff 1234")).toBe("STAFF1234");
  });
});
