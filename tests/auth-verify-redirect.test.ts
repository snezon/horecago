import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma, resetDb } from "./helpers/db";
import { createMagicLink } from "@/lib/auth-token";
import { sendEmail as sendEmailImpl } from "@/lib/email";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
}));

// Сессию кладём в куки — вне запроса Next их не даёт, подменяем хранилище.
vi.mock("next/headers", () => {
  const store = new Map<string, string>();
  return {
    cookies: () => ({
      get: (name: string) =>
        store.has(name) ? { name, value: store.get(name) } : undefined,
      set: (name: string, value: string) => store.set(name, value),
      delete: (name: string) => store.delete(name),
    }),
  };
});

const { GET, POST } = await import("@/app/auth/verify/route");
const sendEmail = vi.mocked(sendEmailImpl);

const APP_URL = "https://horecago.tech";
const previousAppUrl = process.env.APP_URL;
process.env.APP_URL = APP_URL;
afterAll(() => {
  process.env.APP_URL = previousAppUrl;
});

/** Как запрос выглядит изнутри процесса за Caddy: подтверждение через POST-форму. */
async function verify(token: string | null, extra?: { next?: string; orgId?: string }) {
  if (!token) {
    const res = await GET(new NextRequest("https://localhost:3100/auth/verify"));
    return res.headers.get("location") ?? "";
  }
  const fd = new FormData();
  fd.set("token", token);
  if (extra?.next) fd.set("next", extra.next);
  if (extra?.orgId) fd.set("orgId", extra.orgId);
  const res = await POST(
    new NextRequest("https://localhost:3100/auth/verify", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
      body: fd,
    }),
  );
  return res.headers.get("location") ?? "";
}

async function linkFor(
  email: string,
  role?: "WORKER" | "AGENCY" | "CLIENT" | "HR",
) {
  await createMagicLink(email, role);
  const link = await prisma.magicLink.findFirst({
    where: { email },
    orderBy: { createdAt: "desc" },
  });
  return link!.token;
}

describe("переход по ссылке из письма", () => {
  beforeEach(resetDb);

  it("регистрация работника ведёт на боевой домен, а не на localhost", async () => {
    const location = await verify(await linkFor("worker@example.com", "WORKER"));
    expect(location).toBe(`${APP_URL}/onboarding/worker`);
  });

  it("регистрация заказчика ведёт на боевой домен", async () => {
    const location = await verify(await linkFor("client@example.com", "CLIENT"));
    expect(location).toBe(`${APP_URL}/onboarding/hr`);
  });

  it("регистрация агентства ведёт на боевой домен", async () => {
    const location = await verify(await linkFor("agency@example.com", "AGENCY"));
    expect(location).toBe(`${APP_URL}/onboarding/agency`);
  });

  it("вход работника с заполненным профилем — на ленту", async () => {
    const user = await prisma.user.create({
      data: { email: "old-worker@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({
      data: { userId: user.id, about: "Официант, 3 года" },
    });

    const location = await verify(await linkFor(user.email, "WORKER"));
    expect(location).toBe(`${APP_URL}/feed`);
  });

  it("вход работника без профиля — на онбординг, тоже на боевом домене", async () => {
    const user = await prisma.user.create({
      data: { email: "half-worker@example.com", role: "WORKER" },
    });

    const location = await verify(await linkFor(user.email, "WORKER"));
    expect(location).toBe(`${APP_URL}/onboarding/worker`);
  });

  it("вход агентства — в кабинет агентства", async () => {
    const user = await prisma.user.create({
      data: { email: "old-agency@example.com", role: "AGENCY" },
    });

    const location = await verify(await linkFor(user.email, "AGENCY"));
    expect(location).toBe(`${APP_URL}/agency`);
  });

  it("пустой аккаунт перенимает роль из ссылки: работник → заказчик", async () => {
    // Аккаунт заведён давно ссылкой без роли и с тех пор не использовался.
    // Человек регистрируется как отель — выбор на экране входа единственный
    // сигнал о том, кто он, и роль должна смениться, а не игнорироваться.
    const user = await prisma.user.create({
      data: { email: "blank@example.com", role: "WORKER" },
    });

    const location = await verify(await linkFor(user.email, "CLIENT"));

    expect(location).toBe(`${APP_URL}/onboarding/hr`);
    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.role).toBe("HR");
  });

  it("заполненный профиль соискателя роль из ссылки не перебивает", async () => {
    const user = await prisma.user.create({
      data: { email: "filled-worker@example.com", role: "WORKER" },
    });
    await prisma.workerProfile.create({
      data: { userId: user.id, about: "Официант, 3 года" },
    });

    const location = await verify(await linkFor(user.email, "CLIENT"));

    expect(location).toBe(`${APP_URL}/feed`);
    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.role).toBe("WORKER");
  });

  it("переход по ссылке подтверждает почту", async () => {
    // Ссылка дошла и была открыта — владение адресом доказано.
    const user = await prisma.user.create({
      data: { email: "unverified@example.com", role: "WORKER" },
    });
    expect(user.emailVerifiedAt).toBeNull();

    await verify(await linkFor(user.email, "WORKER"));

    const after = await prisma.user.findUnique({ where: { id: user.id } });
    expect(after!.emailVerifiedAt).not.toBeNull();
  });

  it("новый пользователь из ссылки сразу подтверждён", async () => {
    await verify(await linkFor("fresh@example.com", "WORKER"));
    const user = await prisma.user.findUnique({ where: { email: "fresh@example.com" } });
    expect(user!.emailVerifiedAt).not.toBeNull();
  });

  it("просроченная или отсутствующая ссылка — на страницу входа боевого домена", async () => {
    expect(await verify(null)).toBe(`${APP_URL}/login`);
    expect(await verify("нет-такого-токена")).toBe(`${APP_URL}/login?error=expired`);
  });

  it("сама ссылка в письме ведёт на боевой домен", async () => {
    const token = await linkFor("mail@example.com", "WORKER");
    const [, , html] = sendEmail.mock.calls.at(-1)!;
    expect(html).toContain(`${APP_URL}/auth/verify?token=${token}`);
  });

  it("GET /auth/verify не сжигает одноразовый токен (защита от почтовых сканеров)", async () => {
    const token = await linkFor("scanner@example.com", "WORKER");
    const getRes = await GET(
      new NextRequest(`https://localhost:3100/auth/verify?token=${token}`),
    );
    expect(getRes.status).toBe(200);
    const html = await getRes.text();
    expect(html).toContain('method="POST"');
    expect(html).toContain(token);

    // Токен остался неиспользованным после GET
    const linkRow = await prisma.magicLink.findUnique({ where: { token } });
    expect(linkRow?.used).toBe(false);

    // Последующий POST успешно завершает вход
    const location = await verify(token);
    expect(location).toBe(`${APP_URL}/onboarding/worker`);
  });

  it("POST /auth/verify завершает смену pendingEmail только по токену EMAIL_CHANGE и отзывает старые сессии", async () => {
    const user = await prisma.user.create({
      data: {
        email: "old-mail@example.com",
        pendingEmail: "new-mail@example.com",
        role: "HR",
        emailVerifiedAt: new Date(),
      },
    });
    const oldSession = await prisma.session.create({
      data: {
        token: "old-session-tok",
        userId: user.id,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    expect(oldSession.id).toBeTruthy();

    await createMagicLink(
      "new-mail@example.com",
      "CLIENT",
      undefined,
      30,
      "/profile?emailStatus=verified#email-section",
      { purpose: "EMAIL_CHANGE", targetUserId: user.id },
    );
    const link = await prisma.magicLink.findFirst({
      where: { email: "new-mail@example.com" },
      orderBy: { createdAt: "desc" },
    });
    const location = await verify(link!.token, { next: "/profile?emailStatus=verified#email-section" });
    expect(location).toBe(`${APP_URL}/profile?emailStatus=verified#email-section`);

    const updated = await prisma.user.findUnique({ where: { id: user.id } });
    expect(updated?.email).toBe("new-mail@example.com");
    expect(updated?.pendingEmail).toBeNull();

    const remainingOld = await prisma.session.findUnique({ where: { token: "old-session-tok" } });
    expect(remainingOld).toBeNull();
  });

  it("C-1: чужой pendingEmail НЕ захватывает будущую обычную регистрацию жертвы по LOGIN-ссылке", async () => {
    const attacker = await prisma.user.create({
      data: {
        email: "attacker@example.com",
        pendingEmail: "victim-future@example.com",
        role: "WORKER",
        passwordHash: "attacker-secret-hash",
        emailVerifiedAt: new Date(),
      },
    });

    const victimToken = await linkFor("victim-future@example.com", "CLIENT");
    const location = await verify(victimToken);
    expect(location).toBe(`${APP_URL}/onboarding/hr`);

    // Аккаунт атакующего НЕ переименован в жертву, а pendingEmail очищен
    const attackerAfter = await prisma.user.findUnique({ where: { id: attacker.id } });
    expect(attackerAfter?.email).toBe("attacker@example.com");
    expect(attackerAfter?.pendingEmail).toBeNull();

    // Жертва получила свой чистый аккаунт без passwordHash атакующего
    const victim = await prisma.user.findUnique({ where: { email: "victim-future@example.com" } });
    expect(victim).not.toBeNull();
    expect(victim!.id).not.toBe(attacker.id);
    expect(victim!.passwordHash).toBeNull();
  });

  it("C-2: независимый вход по LOGIN-ссылке сбрасывает неподтверждённый passwordHash (anti pre-takeover)", async () => {
    const preTaken = await prisma.user.create({
      data: {
        email: "pretaken@example.com",
        role: "WORKER",
        passwordHash: "attacker-pre-hash",
        emailVerifiedAt: null,
      },
    });

    const loginToken = await linkFor("pretaken@example.com", "WORKER");
    await verify(loginToken);

    const after = await prisma.user.findUnique({ where: { id: preTaken.id } });
    expect(after?.emailVerifiedAt).not.toBeNull();
    expect(after?.passwordHash).toBeNull();
  });
});
