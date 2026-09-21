import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { applyBounce } from "@/lib/domain/bounce-sync";

const NOW = new Date(2026, 8, 21, 12, 0);

async function sent(messageId: string, email: string, at = NOW) {
  return prisma.emailDelivery.create({
    data: { messageId, email, kind: "login", createdAt: at },
  });
}

const parsed = {
  messageId: "<abc@horecago.tech>",
  recipient: "sleonov@cosmosgroup.ru",
  code: "5.7.1",
  diagnostic: "550 5.7.1 This message is blocked due to security reason",
  remoteMta: "nmail.cosmosgroup.ru",
};

describe("applyBounce", () => {
  beforeEach(resetDb);

  it("помечает письмо недоставленным по Message-ID", async () => {
    await sent("<abc@horecago.tech>", "sleonov@cosmosgroup.ru");

    expect(await applyBounce(parsed, NOW)).toBe(true);

    const row = await prisma.emailDelivery.findFirst();
    expect(row!.status).toBe("BOUNCED");
    expect(row!.failureCode).toBe("5.7.1");
    expect(row!.remoteMta).toBe("nmail.cosmosgroup.ru");
    expect(row!.bouncedAt).not.toBeNull();
  });

  it("без Message-ID находит по адресу самое свежее письмо за сутки", async () => {
    // Запасной ключ: не все отчёты несут References.
    await sent("<старое@horecago.tech>", "sleonov@cosmosgroup.ru", new Date(2026, 8, 21, 9));
    await sent("<свежее@horecago.tech>", "sleonov@cosmosgroup.ru", new Date(2026, 8, 21, 11));

    expect(await applyBounce({ ...parsed, messageId: null }, NOW)).toBe(true);

    const bounced = await prisma.emailDelivery.findFirst({ where: { status: "BOUNCED" } });
    expect(bounced!.messageId).toBe("<свежее@horecago.tech>");
  });

  it("письмо старше суток запасным ключом не трогает", async () => {
    await sent("<вчера@horecago.tech>", "sleonov@cosmosgroup.ru", new Date(2026, 8, 19, 9));

    expect(await applyBounce({ ...parsed, messageId: null }, NOW)).toBe(false);
    expect(await prisma.emailDelivery.count({ where: { status: "BOUNCED" } })).toBe(0);
  });

  it("неопознанный отчёт ничего не портит", async () => {
    expect(await applyBounce({ ...parsed, messageId: "<чужое@example.com>" }, NOW)).toBe(false);
  });

  it("повторный отчёт о том же письме не задваивает отметку", async () => {
    const row = await sent("<abc@horecago.tech>", "sleonov@cosmosgroup.ru");
    await applyBounce(parsed, NOW);
    const first = await prisma.emailDelivery.findUnique({ where: { id: row.id } });

    await applyBounce(parsed, new Date(NOW.getTime() + 3600_000));

    const second = await prisma.emailDelivery.findUnique({ where: { id: row.id } });
    expect(second!.bouncedAt!.getTime()).toBe(first!.bouncedAt!.getTime());
  });
});
