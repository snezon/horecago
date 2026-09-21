import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { sendEmail } = await import("@/lib/email");
const { notify } = await import("@/lib/domain/notify");
const mockedSend = vi.mocked(sendEmail);

async function makeUser() {
  return prisma.user.create({
    data: { email: "w@example.com", role: "WORKER", name: "Иван" },
  });
}

const INPUT = {
  kind: "HIRED" as const,
  title: "Вас взяли на смену",
  body: "Официант на банкет\n23 сентября, 09:00–21:00\n4 500 ₽ за смену",
  url: "/shift/abc",
};

describe("notify", () => {
  beforeEach(async () => {
    await resetDb();
    mockedSend.mockClear();
    mockedSend.mockResolvedValue({ ok: true });
  });

  it("пишет запись в раздел и шлёт письмо", async () => {
    const user = await makeUser();

    const result = await notify(user.id, INPUT);

    expect(result.saved).toBe(true);
    expect(result.emailed).toBe(true);
    const saved = await prisma.notification.findFirst();
    expect(saved!.title).toBe("Вас взяли на смену");
    expect(saved!.readAt).toBeNull();
  });

  it("письмо собирается из тех же заголовка, текста и ссылки", async () => {
    const user = await makeUser();

    await notify(user.id, INPUT);

    const [to, subject, html] = mockedSend.mock.calls[0]!;
    expect(to).toBe("w@example.com");
    expect(subject).toBe("Вас взяли на смену");
    expect(html).toContain("Официант на банкет");
    expect(html).toContain("/shift/abc");
  });

  it("сбой почты не отменяет запись и не бросает наружу", async () => {
    // Найм состоялся: почта чинится, смена нет.
    const user = await makeUser();
    mockedSend.mockResolvedValue({ ok: false, error: "отбито" });

    const result = await notify(user.id, INPUT);

    expect(result.emailed).toBe(false);
    expect(result.saved).toBe(true);
    expect(await prisma.notification.count()).toBe(1);
  });

  it("несуществующий пользователь не роняет вызов", async () => {
    const result = await notify("нет-такого", INPUT);
    expect(result.saved).toBe(false);
    expect(mockedSend).not.toHaveBeenCalled();
  });
});
