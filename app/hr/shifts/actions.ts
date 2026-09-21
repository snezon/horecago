"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hireApplication, releaseHire, syncShiftStatus } from "@/lib/domain/hiring";
import { notifyHired, notifyHireReleased } from "@/lib/domain/hire-notice";
import { describeShiftChanges, notifyHiredAboutChanges } from "@/lib/domain/shift-changes";
import { computeDecideAt, DEFAULT_AUTO_HIRE_WINDOW_MIN } from "@/lib/domain/auto-hire";
import { formatMetroSelection } from "@/lib/domain/metro-input";
import { resolveStations } from "@/lib/domain/metro";
import { cityKeyOf } from "@/lib/domain/city";
import { buildHourlyRange, buildDailyRange, type ShiftKind } from "@/lib/domain/shift-time";

/**
 * Блок «Когда» из формы. Даты и время приходят отдельными полями: слитый
 * datetime-local позволял завести смену на 36 часов, не заметив этого.
 */
function parseWhen(formData: FormData): {
  kind: ShiftKind;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
} {
  const kind: ShiftKind = formData.get("kind") === "DAILY" ? "DAILY" : "HOURLY";

  if (kind === "DAILY") {
    const { shiftStart, shiftEnd } = buildDailyRange(
      String(formData.get("startDate") ?? ""),
      String(formData.get("endDate") ?? ""),
      String(formData.get("checkInTime") ?? "09:00"),
    );
    const raw = Number(formData.get("workHoursPerDay"));
    // Вне суток число смысла не имеет; лучше пусто, чем «работа 30 ч в сутки».
    const workHoursPerDay =
      Number.isInteger(raw) && raw >= 1 && raw <= 24 ? raw : null;
    return { kind, shiftStart, shiftEnd, workHoursPerDay };
  }

  const { shiftStart, shiftEnd } = buildHourlyRange(
    String(formData.get("date") ?? ""),
    String(formData.get("startTime") ?? ""),
    String(formData.get("endTime") ?? ""),
  );
  return { kind, shiftStart, shiftEnd, workHoursPerDay: null };
}


/** Условия смены из формы: город, станции и галочки допуска. */
async function parseRequirements(formData: FormData) {
  const city = String(formData.get("city") ?? "").trim().slice(0, 80);
  const metro = formatMetroSelection(
    await resolveStations(city, String(formData.get("metro") ?? "")),
  );
  const rawWindow = Number(formData.get("autoHireWindowMin"));
  return {
    city,
    // Ключ считается там же, где пишется город: разные формулы в разных
    // местах и есть тот разнобой, когда смена не находится по своему городу.
    cityKey: cityKeyOf(city),
    metro,
    requireMedBook: Boolean(formData.get("requireMedBook")),
    requireWorkPermit: Boolean(formData.get("requireWorkPermit")),
    paysTravel: Boolean(formData.get("paysTravel")),
    providesMeal: Boolean(formData.get("providesMeal")),
    providesLodging: Boolean(formData.get("providesLodging")),
    autoHire: Boolean(formData.get("autoHire")),
    autoHireWindowMin: Number.isFinite(rawWindow) && rawWindow > 0
      ? rawWindow
      : DEFAULT_AUTO_HIRE_WINDOW_MIN,
  };
}

export async function createShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const payment = Math.max(0, Number(formData.get("payment") ?? 0));
  const paymentNote = String(formData.get("paymentNote") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim();
  const positionId = Number(formData.get("positionId"));
  const headcount = Math.max(1, Number(formData.get("headcount") ?? 1));
  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;

  const requirements = await parseRequirements(formData);
  const publishedAt = new Date();

  const v = await prisma.shift.create({
    data: {
      hrId: user.id, positionId, title, description,
      payment, paymentNote, address, headcount,
      shiftStart, shiftEnd,
      kind: when.kind,
      workHoursPerDay: when.workHoursPerDay,
      ...requirements,
      autoHireDecideAt: requirements.autoHire
        ? computeDecideAt(publishedAt, requirements.autoHireWindowMin, shiftStart)
        : null,
    },
  });

  redirect(`/hr/shifts/${v.id}`);
}

export async function updateShift(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id"));
  const v = await prisma.shift.findUnique({ where: { id } });
  if (!v || v.hrId !== user.id) redirect("/hr");

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const payment = Math.max(0, Number(formData.get("payment") ?? v.payment));
  const paymentNote = String(formData.get("paymentNote") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim();
  const headcount = Math.max(v.hiredCount, Number(formData.get("headcount") ?? 1));
  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;

  const requirements = await parseRequirements(formData);
  // Отсчёт идёт от публикации смены, а не от правки: иначе заказчик,
  // поправивший опечатку, каждый раз отодвигал бы авто-найм. Но окно, которое
  // он только что выбрал, учитывается — раньше однажды вычисленный срок
  // замерзал навсегда, и выбор «через 12 часов» ничего не менял: окно в базу
  // ложилось, а момент решения оставался прежним.
  const autoHireDecideAt = requirements.autoHire
    ? computeDecideAt(v.createdAt, requirements.autoHireWindowMin, shiftStart)
    : null;

  await prisma.shift.update({
    where: { id },
    data: {
      title, description, payment, paymentNote, address, headcount,
      shiftStart, shiftEnd,
      kind: when.kind,
      workHoursPerDay: when.workHoursPerDay,
      ...requirements,
      autoHireDecideAt,
    },
  });
  // Статус не вычисляем здесь по снимку v, прочитанному выше: между чтением
  // и этой записью параллельно мог пройти найм. syncShiftStatus сам перечитает
  // актуальный счётчик и условно обновит статус.
  await syncShiftStatus(id);

  // Сравниваем снимок до правки с тем, что записали: нанятый должен узнать
  // о сдвиге времени, переезде и смене оплаты, а не приехать не в тот час.
  const changes = describeShiftChanges(v, {
    title,
    shiftStart,
    shiftEnd,
    address,
    payment,
    kind: when.kind,
    workHoursPerDay: when.workHoursPerDay,
  });
  await notifyHiredAboutChanges(id, changes);

  revalidatePath(`/hr/shifts/${id}`);
}

export async function hireApplicant(formData: FormData) {
  const user = await requireUser();
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app) return;

  const result = await hireApplication(appId, user.id);
  if (result === "NO_SEATS") {
    redirect(`/hr/shifts/${app.shiftId}?error=no_seats`);
  }
  if (result === "HIRED") await notifyHired(appId);
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function rejectApplicant(formData: FormData) {
  const user = await requireUser();
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({
    where: { id: appId },
    include: { shift: true },
  });
  if (!app || app.shift.hrId !== user.id) return;
  if (app.status !== "PENDING") return;
  await prisma.application.update({ where: { id: appId }, data: { status: "REJECTED" } });
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function releaseApplicant(formData: FormData) {
  const user = await requireUser();
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app) return;

  await releaseHire(appId, user.id);
  await notifyHireReleased(appId);
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}
