import { describe, it, expect, beforeEach, vi } from "vitest";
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
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ ok: true }),
}));

const { applyToShift } = await import("@/app/shift/[id]/actions");

async function scene(
  startsIn = 86_400_000,
  photoUrl: string | null = "/uploads/photo.jpg",
  opts?: { kind?: "HOURLY" | "DAILY"; durationHours?: number; requiredGrade?: string | null },
) {
  const hr = await prisma.user.create({ data: { email: "hr@example.com", role: "HR" } });
  const worker = await prisma.user.create({ data: { email: "w@example.com", role: "WORKER" } });
  await prisma.workerProfile.create({
    data: { userId: worker.id, about: "Опыт есть", photoUrl },
  });
  cookieStore.set("horeca_session", "сессия");
  await prisma.session.create({
    data: { userId: worker.id, token: "сессия", expiresAt: new Date(Date.now() + 86_400_000) },
  });
  const position = await prisma.position.create({ data: { name: "Бармен" } });
  const start = new Date(Date.now() + startsIn);
  const durationHours = opts?.durationHours ?? 8;
  const shift = await prisma.shift.create({
    data: {
      hrId: hr.id, positionId: position.id, title: "Бар на вечер",
      description: "Бар", payment: 4000, address: "Клин",
      kind: opts?.kind ?? "HOURLY",
      requiredGrade: opts?.requiredGrade ?? null,
      shiftStart: start, shiftEnd: new Date(start.getTime() + durationHours * 3600_000),
    },
  });
  return { worker, position, shift, hr };
}

function form(shiftId: string) {
  const fd = new FormData();
  fd.set("shiftId", shiftId);
  return fd;
}

describe("applyToShift", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("отклик сам добавляет позицию смены в навыки", async () => {
    // Спрашивать «на каких позициях работаете» при отклике на конкретную
    // позицию незачем — человек уже ответил самим откликом.
    const { worker, position, shift } = await scene();

    await applyToShift(form(shift.id));

    const skills = await prisma.workerSkill.findMany({ where: { workerId: worker.id } });
    expect(skills.map((s) => s.positionId)).toEqual([position.id]);
  });

  it("повторный отклик навык не дублирует", async () => {
    const { worker, shift } = await scene();

    await applyToShift(form(shift.id));
    await applyToShift(form(shift.id));

    expect(await prisma.workerSkill.count({ where: { workerId: worker.id } })).toBe(1);
    expect(await prisma.application.count()).toBe(1);
  });

  it("без фото откликнуться нельзя", async () => {
    // Заказчик нанимает человека, а не строку: по безликим откликам он
    // просто не выбирает.
    const { shift } = await scene(86_400_000, null);

    await expect(applyToShift(form(shift.id))).rejects.toThrow(
      "REDIRECT:/profile?need=photo",
    );
    expect(await prisma.application.count()).toBe(0);
  });

  it("на сгоревшую почасовую смену откликнуться нельзя", async () => {
    const { shift } = await scene(-3600_000);

    await applyToShift(form(shift.id));

    expect(await prisma.application.count()).toBe(0);
  });

  it("на идущую многодневную (DAILY) смену можно откликнуться до её окончания", async () => {
    const { shift } = await scene(-3600_000, "/uploads/photo.jpg", {
      kind: "DAILY",
      durationHours: 48,
    });

    await applyToShift(form(shift.id));

    expect(await prisma.application.count()).toBe(1);
  });

  it("на завершившуюся многодневную (DAILY) смену откликнуться нельзя", async () => {
    const { shift } = await scene(-72 * 3600_000, "/uploads/photo.jpg", {
      kind: "DAILY",
      durationHours: 48,
    });

    await applyToShift(form(shift.id));

    expect(await prisma.application.count()).toBe(0);
  });

  it("блокирует отклик, если грейд исполнителя по специальности ниже требуемого или не указан", async () => {
    const { worker, position, shift, hr } = await scene(86_400_000, "/uploads/photo.jpg", {
      requiredGrade: "EXPERIENCED",
    });

    // Без указанной специальности откликнуться нельзя
    await expect(applyToShift(form(shift.id))).rejects.toThrow(
      `REDIRECT:/shift/${shift.id}?notice=grade_mismatch`,
    );
    expect(await prisma.application.count()).toBe(0);

    // С грейдом Новичок на смену Опытный — нельзя
    await prisma.workerSkill.create({
      data: { workerId: worker.id, positionId: position.id, grade: "NOVICE" },
    });
    await expect(applyToShift(form(shift.id))).rejects.toThrow(
      `REDIRECT:/shift/${shift.id}?notice=grade_mismatch`,
    );
    expect(await prisma.application.count()).toBe(0);

    // Повышаем до Профи — теперь можно откликнуться на Опытного!
    await prisma.workerSkill.update({
      where: { workerId_positionId: { workerId: worker.id, positionId: position.id } },
      data: { grade: "PRO" },
    });
    await applyToShift(form(shift.id));
    expect(await prisma.application.count()).toBe(1);

    // Но по другой специальности (Клинер = Новичок) на смену Профи — нельзя
    const cleanerPos = await prisma.position.create({ data: { name: "Клинер" } });
    await prisma.workerSkill.create({
      data: { workerId: worker.id, positionId: cleanerPos.id, grade: "NOVICE" },
    });
    const cleanerProShift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        positionId: cleanerPos.id,
        title: "Клинер Профи",
        description: "Уборка",
        payment: 5000,
        address: "Клин",
        requiredGrade: "PRO",
        shiftStart: new Date(Date.now() + 86_400_000),
        shiftEnd: new Date(Date.now() + 94_400_000),
      },
    });
    await expect(applyToShift(form(cleanerProShift.id))).rejects.toThrow(
      `REDIRECT:/shift/${cleanerProShift.id}?notice=grade_mismatch`,
    );
    expect(await prisma.application.count()).toBe(1);
  });

  it("запрещает отклик, если на время новой смены уже есть одобренная (HIRED) смена", async () => {
    const { worker, position, shift, hr } = await scene(86_400_000, "/uploads/photo.jpg");

    // У работника уже есть одобренная смена в пересекающееся время
    const hiredShift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        positionId: position.id,
        title: "Одобренная смена",
        description: "Зал",
        payment: 4500,
        address: "Клин",
        shiftStart: new Date(shift.shiftStart.getTime() + 2 * 3600_000),
        shiftEnd: new Date(shift.shiftEnd.getTime() + 2 * 3600_000),
      },
    });
    await prisma.application.create({
      data: { shiftId: hiredShift.id, workerId: worker.id, status: "HIRED" },
    });

    await expect(applyToShift(form(shift.id))).rejects.toThrow(
      `REDIRECT:/shift/${shift.id}?notice=time_conflict`,
    );
    expect(await prisma.application.count({ where: { shiftId: shift.id } })).toBe(0);

    // Смена на следующий день (без пересечения) — отклик разрешён
    const nextDayShift = await prisma.shift.create({
      data: {
        hrId: hr.id,
        positionId: position.id,
        title: "Смена завтра",
        description: "Зал",
        payment: 4500,
        address: "Клин",
        shiftStart: new Date(hiredShift.shiftEnd.getTime() + 3600_000),
        shiftEnd: new Date(hiredShift.shiftEnd.getTime() + 9 * 3600_000),
      },
    });
    await applyToShift(form(nextDayShift.id));
    expect(await prisma.application.count({ where: { shiftId: nextDayShift.id } })).toBe(1);
  });
});
