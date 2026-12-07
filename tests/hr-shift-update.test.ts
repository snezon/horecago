import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, resetDb } from "./helpers/db";
import { createOrg } from "@/lib/domain/orgs";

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

const { updateShift } = await import("@/app/hr/shifts/actions");

const CREATED_AT = new Date(2026, 8, 21, 11, 54);
const SHIFT_START = new Date(2026, 8, 23, 12, 0);

async function makeShift(windowMin: number, decideAt: Date | null) {
  const hr = await prisma.user.create({
    data: { email: "hotel@example.com", role: "HR" },
  });
  const org = await createOrg({ type: "CLIENT", name: "Отель Клин", ownerUserId: hr.id });
  cookieStore.set("horeca_session", "тестовая-сессия");
  await prisma.session.create({
    data: {
      userId: hr.id,
      activeOrgId: org.id,
      token: "тестовая-сессия",
      expiresAt: new Date(Date.now() + 86400_000),
    },
  });
  const position = await prisma.position.create({ data: { name: "Администратор" } });
  return prisma.shift.create({
    data: {
      hrId: hr.id,
      orgId: org.id,
      positionId: position.id,
      title: "Администратор в ресторан",
      description: "Опыт от 3 лет",
      payment: 4500,
      address: "Клин, отель",
      headcount: 2,
      shiftStart: SHIFT_START,
      shiftEnd: new Date(2026, 8, 23, 21, 0),
      createdAt: CREATED_AT,
      autoHire: true,
      autoHireWindowMin: windowMin,
      autoHireDecideAt: decideAt,
    },
  });
}

async function runSaved(shiftId: string, fn: () => Promise<void>) {
  await fn().catch((e: Error) => {
    if (e.message !== `REDIRECT:/hr/shifts/${shiftId}?saved=1`) throw e;
  });
}

function formFor(shiftId: string, windowMin: number) {
  const fd = new FormData();
  fd.set("id", shiftId);
  fd.set("title", "Администратор в ресторан");
  fd.set("description", "Опыт от 3 лет");
  fd.set("payment", "4500");
  fd.set("address", "Клин, отель");
  fd.set("headcount", "2");
  fd.set("kind", "HOURLY");
  fd.set("date", "2026-09-23");
  fd.set("startTime", "12:00");
  fd.set("endTime", "21:00");
  fd.set("autoHire", "on");
  fd.set("autoHireWindowMin", String(windowMin));
  return fd;
}

describe("updateShift: окно авто-найма", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("смена окна двигает и срок решения", async () => {
    // Раньше срок решения, однажды вычисленный, замерзал навсегда: заказчик
    // выбирал «+12 часов», окно сохранялось, а на экране по-прежнему стояло
    // время «+3 часа» — выглядело как будто кнопка не работает.
    const shift = await makeShift(180, new Date(CREATED_AT.getTime() + 180 * 60_000));

    await runSaved(shift.id, () => updateShift(formFor(shift.id, 720)));

    const after = await prisma.shift.findUnique({ where: { id: shift.id } });
    expect(after!.autoHireWindowMin).toBe(720);
    expect(after!.autoHireDecideAt!.getTime()).toBe(
      CREATED_AT.getTime() + 720 * 60_000,
    );
  });

  it("правка без смены окна срок решения не отодвигает", async () => {
    const shift = await makeShift(180, new Date(CREATED_AT.getTime() + 180 * 60_000));

    await runSaved(shift.id, () => updateShift(formFor(shift.id, 180)));

    const after = await prisma.shift.findUnique({ where: { id: shift.id } });
    expect(after!.autoHireDecideAt!.getTime()).toBe(
      CREATED_AT.getTime() + 180 * 60_000,
    );
  });

  it("снятая галочка авто-найма убирает срок решения", async () => {
    const shift = await makeShift(180, new Date(CREATED_AT.getTime() + 180 * 60_000));
    const fd = formFor(shift.id, 180);
    fd.delete("autoHire");

    await runSaved(shift.id, () => updateShift(fd));

    const after = await prisma.shift.findUnique({ where: { id: shift.id } });
    expect(after!.autoHireDecideAt).toBeNull();
  });
});
