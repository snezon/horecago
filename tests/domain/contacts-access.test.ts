import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { canSeeWorkerContacts } from "@/lib/domain/contacts-access";
import { createOrg } from "@/lib/domain/orgs";

async function employer(email: string, verifiedAt: Date | null) {
  return prisma.user.create({
    data: { email, role: "HR", emailVerifiedAt: verifiedAt },
  });
}

describe("canSeeWorkerContacts", () => {
  beforeEach(resetDb);

  it("подтверждённая почта открывает контакты", async () => {
    const hr = await employer("ok@example.com", new Date());
    expect(await canSeeWorkerContacts(hr.id)).toBe(true);
  });

  it("неподтверждённая закрывает", async () => {
    // Единственный настоящий вред от регистрации на чужой адрес — собрать
    // под видом отеля телефоны живых людей.
    const hr = await employer("no@example.com", null);
    expect(await canSeeWorkerContacts(hr.id)).toBe(false);
  });

  it("подтверждение организации вручную тоже открывает", async () => {
    // Ответ для корпоративной почты, до которой письмо не дойдёт никогда.
    const hr = await employer("corp@example.com", null);
    await createOrg({ type: "CLIENT", name: "Отель", ownerUserId: hr.id, verified: true });

    expect(await canSeeWorkerContacts(hr.id)).toBe(true);
  });

  it("неподтверждённая организация не открывает", async () => {
    const hr = await employer("corp2@example.com", null);
    await createOrg({ type: "CLIENT", name: "Отель", ownerUserId: hr.id });

    expect(await canSeeWorkerContacts(hr.id)).toBe(false);
  });

  it("несуществующий пользователь контактов не получает", async () => {
    expect(await canSeeWorkerContacts("нет-такого")).toBe(false);
  });
});
