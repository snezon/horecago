import { describe, it, expect, beforeEach } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { splitReceptionAdmin } from "@/lib/domain/positions";

async function makeShiftOn(positionId: number) {
  const hr = await prisma.user.create({ data: { email: "h@example.com", role: "HR" } });
  return prisma.shift.create({
    data: {
      hrId: hr.id,
      positionId,
      title: "Администратор в ресторан",
      description: "Опыт от 3 лет",
      payment: 4500,
      address: "Клин",
      shiftStart: new Date(2026, 8, 23, 9),
      shiftEnd: new Date(2026, 8, 23, 21),
    },
  });
}

describe("splitReceptionAdmin", () => {
  beforeEach(resetDb);

  it("переименовывает склейку в «Администратор» и заводит «Ресепшн»", async () => {
    // Именно переименование, а не удаление: на старой позиции уже висят
    // смены и навыки работников, и удаление стёрло бы их историю.
    const old = await prisma.position.create({ data: { name: "Ресепшн/Администратор" } });
    const shift = await makeShiftOn(old.id);

    const result = await splitReceptionAdmin();

    expect(result.renamed).toBe("Администратор");
    expect(result.created).toBe("Ресепшн");
    const after = await prisma.shift.findUnique({
      where: { id: shift.id },
      include: { position: true },
    });
    expect(after!.position.name).toBe("Администратор");
    expect(await prisma.position.findUnique({ where: { name: "Ресепшн" } })).not.toBeNull();
  });

  it("повторный запуск ничего не ломает", async () => {
    await prisma.position.create({ data: { name: "Ресепшн/Администратор" } });
    await splitReceptionAdmin();
    await splitReceptionAdmin();

    expect(await prisma.position.count({ where: { name: "Ресепшн" } })).toBe(1);
    expect(await prisma.position.count({ where: { name: "Администратор" } })).toBe(1);
  });

  it("если «Администратор» уже заведён, смены склейки переезжают на него", async () => {
    // Переименование упёрлось бы в уникальность имени и уронило бы запуск.
    const old = await prisma.position.create({ data: { name: "Ресепшн/Администратор" } });
    await prisma.position.create({ data: { name: "Администратор" } });
    const shift = await makeShiftOn(old.id);

    await splitReceptionAdmin();

    const after = await prisma.shift.findUnique({
      where: { id: shift.id },
      include: { position: true },
    });
    expect(after!.position.name).toBe("Администратор");
    expect(await prisma.position.count({ where: { name: "Ресепшн/Администратор" } })).toBe(0);
  });
});
