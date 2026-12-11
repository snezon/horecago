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

const { createShift } = await import("@/app/hr/shifts/actions");

async function signInAsHr() {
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
  const position = await prisma.position.create({ data: { name: "Официант" } });
  return { hr, org, position };
}

function baseForm(positionId: number) {
  const fd = new FormData();
  fd.set("positionId", String(positionId));
  fd.set("headcount", "2");
  fd.set("title", "Официант на банкет");
  fd.set("description", "Банкет на 40 человек");
  fd.set("payment", "4500");
  fd.set("address", "Клин, отель");
  return fd;
}

/** createShift заканчивается редиректом — для теста это успех, а не ошибка. */
async function run(action: () => Promise<void>) {
  await action().catch((e: Error) => {
    if (!e.message.startsWith("REDIRECT:")) throw e;
  });
}

function futureYmd(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

describe("createShift: блок «Когда»", () => {
  beforeEach(async () => {
    await resetDb();
    cookieStore.clear();
  });

  it("почасовая смена собирается из даты и двух времён", async () => {
    const { position } = await signInAsHr();
    const dayStr = futureYmd(2);
    const expectedDate = Number(dayStr.slice(-2));
    const fd = baseForm(position.id);
    fd.set("kind", "HOURLY");
    fd.set("date", dayStr);
    fd.set("startTime", "09:00");
    fd.set("endTime", "21:00");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.kind).toBe("HOURLY");
    expect(shift!.shiftStart.getHours()).toBe(9);
    expect(shift!.shiftEnd.getDate()).toBe(expectedDate);
    expect(shift!.shiftEnd.getHours()).toBe(21);
    expect(shift!.workHoursPerDay).toBeNull();
  });

  it("ночная почасовая смена кончается на следующий день", async () => {
    const { position } = await signInAsHr();
    const dayStr = futureYmd(2);
    const nextDayStr = futureYmd(3);
    const fd = baseForm(position.id);
    fd.set("kind", "HOURLY");
    fd.set("date", dayStr);
    fd.set("startTime", "22:00");
    fd.set("endTime", "08:00");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.shiftEnd.getDate()).toBe(Number(nextDayStr.slice(-2)));
  });

  it("суточная смена хранит заезд, выезд и рабочие часы", async () => {
    const { position } = await signInAsHr();
    const startStr = futureYmd(2);
    const endStr = futureYmd(4);
    const fd = baseForm(position.id);
    fd.set("kind", "DAILY");
    fd.set("startDate", startStr);
    fd.set("endDate", endStr);
    fd.set("checkInTime", "14:00");
    fd.set("workHoursPerDay", "12");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.kind).toBe("DAILY");
    expect(shift!.shiftStart.getDate()).toBe(Number(startStr.slice(-2)));
    expect(shift!.shiftEnd.getDate()).toBe(Number(endStr.slice(-2)));
    expect(shift!.workHoursPerDay).toBe(12);
  });

  it("рабочие часы вне 1..24 не сохраняются", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "DAILY");
    fd.set("startDate", futureYmd(2));
    fd.set("endDate", futureYmd(4));
    fd.set("checkInTime", "14:00");
    fd.set("workHoursPerDay", "30");

    await run(() => createShift(fd));

    const shift = await prisma.shift.findFirst();
    expect(shift!.workHoursPerDay).toBeNull();
  });

  it("не даёт опубликовать смену в прошедшем времени", async () => {
    const { position } = await signInAsHr();
    const fd = baseForm(position.id);
    fd.set("kind", "HOURLY");
    fd.set("date", futureYmd(-1));
    fd.set("startTime", "09:00");
    fd.set("endTime", "18:00");

    await expect(createShift(fd)).rejects.toThrow("REDIRECT:/hr/shifts/new?error=past_time");
    expect(await prisma.shift.count()).toBe(0);
  });
});
