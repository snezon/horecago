import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb } from "./helpers/db";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name) } : undefined,
    set: (name: string, value: string) => cookieStore.set(name, value),
    delete: (name: string) => cookieStore.delete(name),
  }),
}));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { POST } = await import("@/app/api/auth/login/route");
const { setPassword } = await import("@/lib/domain/password-auth");

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest("https://horecago.tech/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        "sec-fetch-site": "same-origin",
      },
    }),
  );
}

describe("ручка входа", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("без пароля и без роли отказывает", async () => {
    // Пустая роль раньше молча делала человека работником.
    expect((await post({ email: "a@example.com" })).status).toBe(400);
  });

  it("без пароля с ролью шлёт ссылку", async () => {
    const res = await post({ email: "a@example.com", role: "WORKER" });
    expect(res.status).toBe(200);
    expect(await prisma.magicLink.count()).toBe(1);
  });

  it("верный пароль пускает сразу и роль не спрашивает", async () => {
    const user = await prisma.user.create({
      data: { email: "p@example.com", role: "HR" },
    });
    await setPassword(user.id, "хорошийпароль", null);

    const res = await post({ email: "p@example.com", password: "хорошийпароль" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, role: "HR" });
    expect(await prisma.magicLink.count()).toBe(0);
    expect(await prisma.session.count()).toBe(1);
  });

  it("неверный пароль не пускает и письма не шлёт", async () => {
    const user = await prisma.user.create({
      data: { email: "p2@example.com", role: "WORKER" },
    });
    await setPassword(user.id, "хорошийпароль", null);

    const res = await post({ email: "p2@example.com", password: "мимо" });

    expect(res.status).toBe(401);
    expect(await prisma.magicLink.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });
});
