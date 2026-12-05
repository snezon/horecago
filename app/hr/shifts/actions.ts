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
import { getHotelContext } from "@/lib/domain/permissions";
import { isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";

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

async function parseRequirements(formData: FormData) {
  const city = String(formData.get("city") ?? "").trim().slice(0, 80);
  const metro = formatMetroSelection(
    await resolveStations(city, String(formData.get("metro") ?? "")),
  );
  const rawWindow = Number(formData.get("autoHireWindowMin"));
  return {
    city,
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
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("SHIFTS")) redirect("/hr");

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const paymentNote = String(formData.get("paymentNote") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim();
  const positionId = Number(formData.get("positionId"));
  const headcount = Math.max(1, Number(formData.get("headcount") ?? 1));
  const departmentId = String(formData.get("departmentId") ?? "").trim() || null;
  const gradeId = String(formData.get("gradeId") ?? "").trim() || null;
  const visibility =
    String(formData.get("visibility") ?? "AGENCIES_ONLY") === "PUBLIC"
      ? "PUBLIC"
      : "AGENCIES_ONLY";

  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;
  const publishedAt = new Date();
  const isUrgent = isUrgentShift(shiftStart, publishedAt);

  let hourlyRate = Number(formData.get("hourlyRate") ?? 0) || null;
  if (!hourlyRate && gradeId) {
    const grade = await prisma.positionGrade.findUnique({ where: { id: gradeId } });
    if (grade) {
      hourlyRate = isUrgent
        ? Math.round(grade.baseHourlyRate * grade.urgentMultiplier)
        : grade.baseHourlyRate;
    }
  }

  const hours = plannedHoursOf({
    kind: when.kind,
    shiftStart,
    shiftEnd,
    workHoursPerDay: when.workHoursPerDay,
  });
  const rawPayment = Number(formData.get("payment") ?? 0);
  const payment =
    rawPayment > 0
      ? rawPayment
      : hourlyRate
        ? Math.round(hourlyRate * hours)
        : 0;

  const requirements = await parseRequirements(formData);
  // Супервайзер размещает внутренний запрос для HR отеля (статус REQUESTED),
  // а HR (с правом AGENCIES) публикует сразу агентствам (статус OPEN).
  const initialStatus = ctx.can("AGENCIES") ? "OPEN" : "REQUESTED";

  const v = await prisma.shift.create({
    data: {
      hrId: user.id,
      orgId: ctx.org.id,
      departmentId,
      gradeId,
      positionId,
      title,
      description,
      payment,
      hourlyRate,
      isUrgent,
      visibility,
      paymentNote,
      address,
      headcount,
      shiftStart,
      shiftEnd,
      kind: when.kind,
      workHoursPerDay: when.workHoursPerDay,
      status: initialStatus,
      ...requirements,
      autoHireDecideAt: requirements.autoHire
        ? computeDecideAt(publishedAt, requirements.autoHireWindowMin, shiftStart)
        : null,
    },
  });

  revalidatePath("/hr");
  revalidatePath("/agency/shifts");
  redirect(`/hr/shifts/${v.id}`);
}

/**
 * HR отеля (право AGENCIES) подтверждает запрос супервайзера и отправляет
 * смену аккредитованным агентствам-аутсорсерам.
 */
export async function publishShiftToAgencies(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) redirect("/hr");

  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const shift = await prisma.shift.findFirst({
    where: {
      id,
      OR: [{ orgId: ctx.org.id }, { hrId: user.id }],
    },
  });
  if (!shift || shift.status !== "REQUESTED") return;

  await prisma.shift.update({
    where: { id: shift.id },
    data: { status: "OPEN" },
  });

  revalidatePath("/hr");
  revalidatePath(`/hr/shifts/${shift.id}`);
  revalidatePath("/agency/shifts");
}

export async function updateShift(formData: FormData) {
  const user = await requireUser();
  const ctx = await getHotelContext(user.id);
  const id = String(formData.get("id"));
  const v = await prisma.shift.findUnique({ where: { id } });
  const allowed =
    v &&
    (v.hrId === user.id || (ctx && ctx.can("SHIFTS") && v.orgId === ctx.org.id));
  if (!allowed || !v) redirect("/hr");

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const payment = Math.max(0, Number(formData.get("payment") ?? v.payment));
  const hourlyRate = Number(formData.get("hourlyRate") ?? 0) || v.hourlyRate;
  const paymentNote = String(formData.get("paymentNote") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim();
  const headcount = Math.max(v.hiredCount, Number(formData.get("headcount") ?? 1));
  const visibility =
    formData.get("visibility") === "PUBLIC"
      ? "PUBLIC"
      : formData.get("visibility") === "AGENCIES_ONLY"
        ? "AGENCIES_ONLY"
        : v.visibility;

  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;
  const requirements = await parseRequirements(formData);

  const autoHireDecideAt = requirements.autoHire
    ? computeDecideAt(v.createdAt, requirements.autoHireWindowMin, shiftStart)
    : null;

  await prisma.shift.update({
    where: { id },
    data: {
      title,
      description,
      payment,
      hourlyRate,
      visibility,
      paymentNote,
      address,
      headcount,
      shiftStart,
      shiftEnd,
      kind: when.kind,
      workHoursPerDay: when.workHoursPerDay,
      ...requirements,
      autoHireDecideAt,
    },
  });
  await syncShiftStatus(id);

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
  const ctx = await getHotelContext(user.id);
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app) return;

  const result = await hireApplication(appId, user.id, ctx?.can("AGENCIES") ? ctx.org.id : undefined);
  if (result === "NO_SEATS") {
    redirect(`/hr/shifts/${app.shiftId}?error=no_seats`);
  }
  if (result === "HIRED") await notifyHired(appId);
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function rejectApplicant(formData: FormData) {
  const user = await requireUser();
  const ctx = await getHotelContext(user.id);
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({
    where: { id: appId },
    include: { shift: true },
  });
  const allowed =
    app &&
    (app.shift.hrId === user.id || (ctx && ctx.can("AGENCIES") && app.shift.orgId === ctx.org.id));
  if (!allowed || !app) return;
  if (app.status !== "PENDING") return;
  await prisma.application.update({ where: { id: appId }, data: { status: "REJECTED" } });
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function releaseApplicant(formData: FormData) {
  const user = await requireUser();
  const ctx = await getHotelContext(user.id);
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app) return;

  await releaseHire(appId, user.id, ctx?.can("AGENCIES") ? ctx.org.id : undefined);
  await notifyHireReleased(appId);
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}
