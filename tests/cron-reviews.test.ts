import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetDb } from "./helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { POST } = await import("@/app/api/cron/reviews/route");

function call(secret?: string) {
  const headers = new Headers();
  if (secret) headers.set("x-cron-secret", secret);
  return POST(
    new NextRequest("https://horecago.tech/api/cron/reviews", {
      method: "POST",
      headers,
    }),
  );
}

describe("ручка планировщика отзывов", () => {
  beforeEach(async () => {
    await resetDb();
    process.env.CRON_SECRET = "test-secret";
  });

  it("без заданного секрета не работает вовсе", async () => {
    delete process.env.CRON_SECRET;
    expect((await call()).status).toBe(503);
  });

  it("с чужим секретом отказывает", async () => {
    expect((await call("wrong-secret")).status).toBe(401);
  });

  it("со своим секретом отвечает числом раскрытых", async () => {
    const res = await call("test-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ published: 0 });
  });
});
