"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { unlink } from "fs/promises";
import path from "path";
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
import { getHotelContext, parsePermissions } from "@/lib/domain/permissions";
import { checkWorkerEligibility, isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";
import { geocodeAddress } from "@/lib/domain/geo";
import { notify } from "@/lib/domain/notify";
import { notifyCandidatesAboutNewShift } from "@/lib/domain/new-shift-alerts";
import { shiftLabel } from "@/lib/datetime";
import { isShiftExpired } from "@/lib/domain/feed-days";
import { parseWorkerGrade } from "@/lib/domain/grades";
import { isAgencyPlaceholderEmail } from "@/lib/format";
import { getUploadsDir } from "@/lib/uploads";

function parseWhen(formData: FormData): {
  kind: ShiftKind;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
} {
  const kind: ShiftKind = formData.get("kind") === "DAILY" ? "DAILY" : "HOURLY";

  if (kind === "DAILY") {
    const startDateStr = String(formData.get("startDate") ?? "").trim();
    const endDateStr = String(formData.get("endDate") ?? "").trim() || startDateStr;
    const checkInTime = String(formData.get("checkInTime") ?? "09:00").trim() || "09:00";
    let { shiftStart, shiftEnd } = buildDailyRange(startDateStr, endDateStr, checkInTime);
    if (
      !Number.isNaN(shiftStart.getTime()) &&
      (Number.isNaN(shiftEnd.getTime()) || shiftEnd.getTime() <= shiftStart.getTime())
    ) {
      shiftEnd = new Date(shiftStart.getTime() + 86_400_000);
    }
    const raw = Number(formData.get("workHoursPerDay"));
    const workHoursPerDay =
      Number.isInteger(raw) && raw >= 1 && raw <= 24 ? raw : null;
    return { kind, shiftStart, shiftEnd, workHoursPerDay };
  }

  const { shiftStart, shiftEnd } = buildHourlyRange(
    String(formData.get("date") ?? ""),
    String(formData.get("startTime") ?? "09:00"),
    String(formData.get("endTime") ?? "17:00"),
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
  let positionId = Number(formData.get("positionId") ?? 0);
  const positionName = String(formData.get("positionName") ?? "").trim().slice(0, 80);
  if (!positionId && positionName) {
    const allPositions = await prisma.position.findMany();
    const matched = allPositions.find(
      (p) => p.name.trim().toLowerCase() === positionName.toLowerCase(),
    );
    if (matched) {
      positionId = matched.id;
    }
  }
  if (!positionId) {
    const fallbackPos = await prisma.position.findFirst({ orderBy: { id: "asc" } });
    if (fallbackPos) positionId = fallbackPos.id;
  }
  const rawHeadcount = Number(formData.get("headcount") ?? 1);
  const headcount = Number.isFinite(rawHeadcount)
    ? Math.min(200, Math.max(1, Math.round(rawHeadcount)))
    : 1;
  let departmentId = String(formData.get("departmentId") ?? "").trim() || null;
  if (departmentId) {
    const ownedDept = await prisma.department.findFirst({
      where: { id: departmentId, orgId: ctx.org.id },
      select: { id: true },
    });
    departmentId = ownedDept?.id ?? null;
  }
  const departmentName = String(formData.get("departmentName") ?? "").trim().slice(0, 100);
  if (!departmentId && departmentName) {
    const dept = await prisma.department.upsert({
      where: { orgId_name: { orgId: ctx.org.id, name: departmentName } },
      update: {},
      create: { orgId: ctx.org.id, name: departmentName },
    });
    departmentId = dept.id;
  }

  let gradeId = String(formData.get("gradeId") ?? "").trim() || null;
  if (gradeId) {
    const ownedGrade = await prisma.positionGrade.findFirst({
      where: { id: gradeId, orgId: ctx.org.id },
      select: { id: true },
    });
    gradeId = ownedGrade?.id ?? null;
  }
  const gradeName = String(formData.get("gradeName") ?? "").trim().slice(0, 80);
  const requiredGrade = parseWorkerGrade(formData.get("requiredGrade"));
  const visibility =
    String(formData.get("visibility") ?? "PUBLIC") === "AGENCIES_ONLY"
      ? "AGENCIES_ONLY"
      : "PUBLIC";

  const when = parseWhen(formData);
  const { shiftStart, shiftEnd } = when;
  if (
    Number.isNaN(shiftStart.getTime()) ||
    Number.isNaN(shiftEnd.getTime()) ||
    shiftEnd.getTime() <= shiftStart.getTime()
  ) {
    redirect("/hr/shifts/new?error=invalid_time");
  }
  const publishedAt = new Date();
  if (shiftStart.getTime() <= publishedAt.getTime()) {
    redirect("/hr/shifts/new?error=past_time");
  }
  const isUrgent = isUrgentShift(shiftStart, publishedAt);

  const rawHourlyRate = Number(formData.get("hourlyRate") ?? 0);
  let hourlyRate =
    Number.isFinite(rawHourlyRate) && rawHourlyRate >= 1 && rawHourlyRate <= 50_000
      ? Math.round(rawHourlyRate)
      : null;
  if (!gradeId && gradeName && positionId > 0) {
    const existingGrade = await prisma.positionGrade.findUnique({
      where: { orgId_positionId_name: { orgId: ctx.org.id, positionId, name: gradeName } },
    });
    if (existingGrade) {
      gradeId = existingGrade.id;
    } else {
      const createdGrade = await prisma.positionGrade.create({
        data: {
          orgId: ctx.org.id,
          positionId,
          name: gradeName,
          baseHourlyRate: Math.max(100, hourlyRate ?? 500),
          urgentMultiplier: 1.5,
        },
      });
      gradeId = createdGrade.id;
    }
  }
  if (!hourlyRate && gradeId) {
    const grade = await prisma.positionGrade.findFirst({
      where: { id: gradeId, orgId: ctx.org.id },
    });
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
    Number.isFinite(rawPayment) && rawPayment > 0 && rawPayment <= 2_000_000
      ? Math.round(rawPayment)
      : hourlyRate
        ? Math.round(hourlyRate * hours)
        : 0;

  const requirements = await parseRequirements(formData);
  // Супервайзер размещает внутренний запрос для HR отеля (статус REQUESTED),
  // а HR (с правом AGENCIES) публикует сразу агентствам (статус OPEN).
  const initialStatus = ctx.can("AGENCIES") ? "OPEN" : "REQUESTED";

  let lat = ctx.org.lat ?? null;
  let lng = ctx.org.lng ?? null;
  if (address && (lat === null || lng === null || address !== ctx.org.address)) {
    const geo = await geocodeAddress(address, requirements.city || ctx.org.city);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
    }
  }

  const v = await prisma.shift.create({
    data: {
      hrId: user.id,
      orgId: ctx.org.id,
      departmentId,
      gradeId,
      requiredGrade,
      positionId,
      title,
      description,
      payment,
      hourlyRate,
      isUrgent,
      visibility,
      paymentNote,
      address,
      lat,
      lng,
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

  // Если смену создал супервайзер (статус REQUESTED) — уведомляем HR/Owner отеля в Telegram, MAX и кабинете
  if (initialStatus === "REQUESTED") {
    const members = await prisma.membership.findMany({
      where: { orgId: ctx.org.id },
      select: { userId: true, role: true, permissions: true },
    });
    const hrTargets = members.filter(
      (m) =>
        m.userId !== user.id &&
        (m.role === "OWNER" || m.role === "ADMIN" || parsePermissions(m.permissions).includes("AGENCIES")),
    );
    const authorName = user.name?.trim() || user.email;
    await Promise.all(
      hrTargets.map((m) =>
        notify(m.userId, {
          kind: "SHIFT_REQUESTED",
          title: `📋 Новая заявка от супервайзера: ${title}`,
          body: [
            `${authorName} запросил персонал в «${ctx.org.name}».`,
            `Когда: ${shiftLabel(shiftStart, shiftEnd)}`,
            `Нужно человек: ${headcount}`,
            "Проверьте заявку и отправьте в работу агентствам / на ленту.",
          ].join("\n"),
          url: `/hr/shifts/${v.id}`,
          buttonText: "Открыть заявку",
        }).catch(() => {}),
      ),
    );
  } else if (initialStatus === "OPEN") {
    void notifyCandidatesAboutNewShift(v.id).catch((err) => {
      console.error("[new-shift-alerts] createShift failed", err);
    });
  }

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
      orgId: ctx.org.id,
    },
  });
  if (!shift || shift.status !== "REQUESTED") return;
  const now = new Date();
  if (shift.shiftStart.getTime() <= now.getTime()) {
    redirect(`/hr/shifts/${shift.id}?error=shift_started`);
  }

  await prisma.shift.update({
    where: { id: shift.id },
    data: {
      status: "OPEN",
      isUrgent: isUrgentShift(shift.shiftStart, now),
      // Пересчитываем окно автонайма от момента фактической публикации (H-6)
      autoHireDecideAt: shift.autoHire
        ? computeDecideAt(now, shift.autoHireWindowMin, shift.shiftStart)
        : null,
    },
  });

  // Уведомляем супервайзера-автора заявки, что HR опубликовал смену в работу
  if (shift.hrId !== user.id) {
    await notify(shift.hrId, {
      kind: "SHIFT_PUBLISHED",
      title: `🚀 Заявка опубликована: ${shift.title}`,
      body: [
        `HR подтвердил вашу заявку на смену «${shift.title}» и отправил её в подбор.`,
        `Когда: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}`,
        `Нужно человек: ${shift.headcount}`,
      ].join("\n"),
      url: `/hr/shifts/${shift.id}`,
      buttonText: "Открыть смену",
    }).catch(() => {});
  }

  void notifyCandidatesAboutNewShift(shift.id).catch((err) => {
    console.error("[new-shift-alerts] publishShiftToAgencies failed", err);
  });

  revalidatePath("/hr");
  revalidatePath(`/hr/shifts/${shift.id}`);
  revalidatePath("/agency/shifts");
  revalidatePath("/feed");
}

/**
 * Отмена / закрытие смены (доступно HR с правом SHIFTS или автору черновика REQUESTED).
 */
export async function cancelShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  const id = String(formData.get("id") ?? "");
  if (!id || !ctx) redirect("/hr");

  const shift = await prisma.shift.findFirst({
    where: { id, orgId: ctx.org.id },
  });
  if (!shift) redirect("/hr");

  const allowed =
    ctx.can("AGENCIES") || (ctx.can("SHIFTS") && shift.status === "REQUESTED" && shift.hrId === user.id);
  if (!allowed) redirect(`/hr/shifts/${id}`);

  if (shift.status === "REQUESTED" && shift.hiredCount === 0) {
    const files = await prisma.shiftFile.findMany({
      where: { shiftId: shift.id },
      select: { url: true },
    });
    // Атомарное удаление только пока смена остаётся REQUESTED без нанятых (защита от гонки с публикацией)
    const deleted = await prisma.shift.deleteMany({
      where: { id: shift.id, status: "REQUESTED", hiredCount: 0 },
    });
    if (deleted.count === 0) {
      redirect(`/hr/shifts/${id}`);
    }
    const uploadDir = getUploadsDir();
    await Promise.all(
      files.map((f) => unlink(path.join(uploadDir, path.basename(f.url))).catch(() => {})),
    );
  } else {
    // Атомарная проверка и отмена смены внутри транзакции (защита от TOCTOU с чекином/оплатой)
    const cancelTx = await prisma.$transaction(async (tx) => {
      const activeBillingApp = await tx.application.findFirst({
        where: {
          shiftId: shift.id,
          status: "HIRED",
          OR: [
            { checkedInAt: { not: null } },
            { outcome: { not: null } },
            { supervisorConfirmedAt: { not: null } },
            { payoutStatus: { in: ["PAID", "PROCESSING"] } },
          ],
        },
        select: { id: true },
      });
      if (activeBillingApp) {
        return { locked: true as const, hiredToReleaseIds: [] as string[] };
      }
      await tx.shift.update({
        where: { id: shift.id },
        data: { status: "CANCELLED" },
      });
      await tx.application.updateMany({
        where: { shiftId: shift.id, status: "PENDING" },
        data: { status: "REJECTED" },
      });
      const hiredToRelease = await tx.application.findMany({
        where: {
          shiftId: shift.id,
          status: "HIRED",
          checkedInAt: null,
          outcome: null,
          supervisorConfirmedAt: null,
          payoutStatus: { notIn: ["PAID", "PROCESSING"] },
        },
        select: { id: true },
      });
      return { locked: false as const, hiredToReleaseIds: hiredToRelease.map((a) => a.id) };
    });

    if (cancelTx.locked) {
      redirect(`/hr/shifts/${id}?error=cancel_locked`);
    }
    for (const appIdToRelease of cancelTx.hiredToReleaseIds) {
      const released = await releaseHire(appIdToRelease, user.id, ctx.org.id);
      if (released === "RELEASED") {
        await notifyHireReleased(appIdToRelease).catch(() => {});
      }
    }
  }

  revalidatePath("/hr");
  revalidatePath("/agency/shifts");
  revalidatePath("/feed");
  redirect("/hr");
}

export async function updateShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  const id = String(formData.get("id"));
  const v = await prisma.shift.findUnique({ where: { id } });
  const canEdit =
    v &&
    ctx &&
    v.status !== "CANCELLED" &&
    v.orgId === ctx.org.id &&
    (ctx.can("AGENCIES") ||
      (ctx.can("SHIFTS") && v.status === "REQUESTED" && v.hrId === user.id));
  if (!canEdit || !v) redirect("/hr");

  const title = String(formData.get("title") ?? "").trim() || v.title;
  const description = String(formData.get("description") ?? "").trim() || v.description;
  const hourlyRateRaw = String(formData.get("hourlyRate") ?? "").trim();
  const parsedHourlyRate = hourlyRateRaw === "" ? null : Number(hourlyRateRaw);
  const hourlyRate =
    parsedHourlyRate === null
      ? null
      : Number.isFinite(parsedHourlyRate) && parsedHourlyRate >= 1 && parsedHourlyRate <= 50_000
        ? Math.round(parsedHourlyRate)
        : v.hourlyRate;
  const paymentNote = String(formData.get("paymentNote") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || v.address;
  const rawEditHeadcount = Number(formData.get("headcount") ?? v.headcount);
  const headcount = Number.isFinite(rawEditHeadcount)
    ? Math.min(200, Math.max(Math.max(1, v.hiredCount), Math.round(rawEditHeadcount)))
    : Math.max(1, v.hiredCount, v.headcount);
  const visibility = ctx.can("AGENCIES")
    ? formData.get("visibility") === "PUBLIC"
      ? "PUBLIC"
      : formData.get("visibility") === "AGENCIES_ONLY"
        ? "AGENCIES_ONLY"
        : v.visibility
    : v.visibility;

  const when = parseWhen(formData);
  const shiftStart = Number.isNaN(when.shiftStart.getTime()) ? v.shiftStart : when.shiftStart;
  if (
    !Number.isNaN(when.shiftStart.getTime()) &&
    !Number.isNaN(when.shiftEnd.getTime()) &&
    when.shiftEnd.getTime() <= shiftStart.getTime()
  ) {
    redirect(`/hr/shifts/${id}?error=invalid_time`);
  }
  if (
    shiftStart.getTime() !== v.shiftStart.getTime() &&
    shiftStart.getTime() <= Date.now()
  ) {
    redirect(`/hr/shifts/${id}?error=past_time`);
  }
  const shiftEnd =
    Number.isNaN(when.shiftEnd.getTime()) || when.shiftEnd.getTime() <= shiftStart.getTime()
      ? v.shiftEnd
      : when.shiftEnd;

  const hours = plannedHoursOf({
    kind: when.kind,
    shiftStart,
    shiftEnd,
    workHoursPerDay: when.workHoursPerDay,
  });
  const paymentRaw = String(formData.get("payment") ?? "").trim();
  const parsedPaymentNum = paymentRaw === "" ? 0 : Number(paymentRaw);
  const parsedPayment =
    Number.isFinite(parsedPaymentNum) && parsedPaymentNum > 0 && parsedPaymentNum <= 2_000_000
      ? Math.round(parsedPaymentNum)
      : 0;
  const payment =
    parsedPayment > 0
      ? parsedPayment
      : hourlyRate && hours > 0
        ? Math.round(hourlyRate * hours)
        : v.payment;

  const requirements = await parseRequirements(formData);

  let departmentId: string | null = v.departmentId;
  const departmentNameRaw = formData.get("departmentName");
  if (departmentNameRaw !== null) {
    const deptName = String(departmentNameRaw).trim().slice(0, 100);
    if (!deptName) {
      departmentId = null;
    } else {
      const dept = await prisma.department.upsert({
        where: { orgId_name: { orgId: ctx.org.id, name: deptName } },
        update: {},
        create: { orgId: ctx.org.id, name: deptName },
      });
      departmentId = dept.id;
    }
  } else {
    const departmentIdRaw = formData.get("departmentId");
    if (departmentIdRaw !== null) {
      const candidateDeptId = String(departmentIdRaw).trim() || null;
      if (candidateDeptId) {
        const ownedDept = await prisma.department.findFirst({
          where: { id: candidateDeptId, orgId: ctx.org.id },
          select: { id: true },
        });
        departmentId = ownedDept?.id ?? null;
      } else {
        departmentId = null;
      }
    }
  }

  let gradeId: string | null = v.gradeId;
  const gradeNameRaw = formData.get("gradeName");
  if (gradeNameRaw !== null) {
    const gradeName = String(gradeNameRaw).trim().slice(0, 80);
    if (!gradeName) {
      gradeId = null;
    } else {
      const existingGrade = await prisma.positionGrade.findUnique({
        where: { orgId_positionId_name: { orgId: ctx.org.id, positionId: v.positionId, name: gradeName } },
      });
      if (existingGrade) {
        gradeId = existingGrade.id;
      } else {
        const createdGrade = await prisma.positionGrade.create({
          data: {
            orgId: ctx.org.id,
            positionId: v.positionId,
            name: gradeName,
            baseHourlyRate: Math.max(100, hourlyRate ?? 500),
            urgentMultiplier: 1.5,
          },
        });
        gradeId = createdGrade.id;
      }
    }
  } else {
    const gradeIdRaw = formData.get("gradeId");
    if (gradeIdRaw !== null) {
      const candidateGradeId = String(gradeIdRaw).trim() || null;
      if (candidateGradeId) {
        const ownedGrade = await prisma.positionGrade.findFirst({
          where: { id: candidateGradeId, orgId: ctx.org.id },
          select: { id: true },
        });
        gradeId = ownedGrade?.id ?? null;
      } else {
        gradeId = null;
      }
    }
  }

  const requiredGradeRaw = formData.get("requiredGrade");
  const requiredGrade =
    requiredGradeRaw !== null ? parseWorkerGrade(requiredGradeRaw) : v.requiredGrade;

  let lat = v.lat;
  let lng = v.lng;
  if (address && address !== v.address) {
    const geo = await geocodeAddress(address, requirements.city || v.city);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
    }
  }

  // Внутри транзакции перепроверяем актуальный hiredCount и наличие заблокированных заявок (H-7),
  // чтобы внешние HTTP-запросы (геокодинг/DaData) не создавали гонку с чекином, оплатой или наймом.
  const txOut = await prisma.$transaction(async (tx) => {
    const freshShift = await tx.shift.findUnique({ where: { id } });
    if (!freshShift || freshShift.status === "CANCELLED") return null;

    const lockedApp = await tx.application.findFirst({
      where: {
        shiftId: id,
        status: "HIRED",
        OR: [
          { checkedInAt: { not: null } },
          { outcome: { not: null } },
          { supervisorConfirmedAt: { not: null } },
          { payoutStatus: { in: ["PAID", "PROCESSING"] } },
        ],
      },
      select: { id: true },
    });

    // Блокируем изменение ставки и расписания, если уже есть нанятые исполнители (hiredCount > 0) или чекин/оплата
    const isLocked = Boolean(lockedApp) || freshShift.hiredCount > 0;
    const finalHourlyRate = isLocked ? freshShift.hourlyRate : hourlyRate;
    const finalPayment = isLocked ? freshShift.payment : payment;
    const finalShiftStart = isLocked ? freshShift.shiftStart : shiftStart;
    const finalShiftEnd = isLocked ? freshShift.shiftEnd : shiftEnd;
    const finalKind = isLocked ? freshShift.kind : when.kind;
    const finalWorkHoursPerDay = isLocked ? freshShift.workHoursPerDay : when.workHoursPerDay;
    const finalDepartmentId = isLocked ? freshShift.departmentId : departmentId;
    const finalGradeId = isLocked ? freshShift.gradeId : gradeId;
    const finalRequiredGrade = isLocked ? freshShift.requiredGrade : requiredGrade;
    const safeHeadcount = Math.max(freshShift.hiredCount, headcount);
    const autoHireDecideAt = requirements.autoHire
      ? computeDecideAt(freshShift.createdAt, requirements.autoHireWindowMin, finalShiftStart)
      : null;

    const triedLockedChange =
      isLocked &&
      (hourlyRate !== freshShift.hourlyRate ||
        payment !== freshShift.payment ||
        shiftStart.getTime() !== freshShift.shiftStart.getTime() ||
        shiftEnd.getTime() !== freshShift.shiftEnd.getTime() ||
        when.kind !== freshShift.kind ||
        when.workHoursPerDay !== freshShift.workHoursPerDay ||
        departmentId !== freshShift.departmentId ||
        gradeId !== freshShift.gradeId);

    await tx.shift.update({
      where: { id },
      data: {
        title,
        description,
        payment: finalPayment,
        hourlyRate: finalHourlyRate,
        departmentId: finalDepartmentId,
        gradeId: finalGradeId,
        requiredGrade: finalRequiredGrade,
        visibility,
        paymentNote,
        address,
        lat,
        lng,
        headcount: safeHeadcount,
        shiftStart: finalShiftStart,
        shiftEnd: finalShiftEnd,
        isUrgent: isLocked ? freshShift.isUrgent : isUrgentShift(finalShiftStart, freshShift.createdAt),
        kind: finalKind,
        workHoursPerDay: finalWorkHoursPerDay,
        ...requirements,
        autoHireDecideAt,
      },
    });

    return {
      freshShift,
      finalPayment,
      finalShiftStart,
      finalShiftEnd,
      finalKind,
      finalWorkHoursPerDay,
      triedLockedChange,
    };
  });

  if (!txOut) redirect("/hr");

  if (txOut.freshShift.status !== "CANCELLED" && txOut.freshShift.status !== "REQUESTED") {
    await syncShiftStatus(id);
  }

  const changes = describeShiftChanges(txOut.freshShift, {
    title,
    shiftStart: txOut.finalShiftStart,
    shiftEnd: txOut.finalShiftEnd,
    address,
    payment: txOut.finalPayment,
    kind: txOut.finalKind,
    workHoursPerDay: txOut.finalWorkHoursPerDay,
  });
  await notifyHiredAboutChanges(id, changes);

  if (
    txOut.freshShift.status === "OPEN" &&
    txOut.freshShift.visibility === "AGENCIES_ONLY" &&
    visibility === "PUBLIC"
  ) {
    void notifyCandidatesAboutNewShift(id).catch((err) => {
      console.error("[new-shift-alerts] updateShift visibility failed", err);
    });
  }

  revalidatePath(`/hr/shifts/${id}`);
  revalidatePath("/hr");
  revalidatePath("/feed");
  revalidatePath("/agency/shifts");
  redirect(`/hr/shifts/${id}?saved=1${txOut.triedLockedChange ? "&locked=schedule" : ""}`);
}

export async function hireApplicant(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) return;
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app || app.initiator === "HR") return;

  // Защита от гонки подмены ставки (FIN-1): проверяем ставку, которую видел HR в момент клика
  let expectedQuotedHourlyRate: number | null | undefined = undefined;
  if (formData.has("expectedQuotedHourlyRate")) {
    const rawExpected = String(formData.get("expectedQuotedHourlyRate") ?? "").trim();
    if (rawExpected === "") {
      expectedQuotedHourlyRate = null;
    } else {
      const parsed = Number(rawExpected);
      expectedQuotedHourlyRate = Number.isFinite(parsed) ? Math.round(parsed) : null;
    }
  }

  const result = await hireApplication(appId, user.id, ctx.org.id, {
    now: new Date(),
    disallowInitiator: "HR",
    expectedQuotedHourlyRate,
  });
  if (result === "RATE_CHANGED") {
    redirect(`/hr/shifts/${app.shiftId}?error=rate_changed`);
  }
  if (result === "SELF_HIRE") {
    redirect(`/hr/shifts/${app.shiftId}?error=self_hire`);
  }
  if (result === "NO_SEATS") {
    redirect(`/hr/shifts/${app.shiftId}?error=no_seats`);
  }
  if (result === "BLOCKED") {
    redirect(`/hr/shifts/${app.shiftId}?error=blocked`);
  }
  if (result === "CONFLICT") {
    redirect(`/hr/shifts/${app.shiftId}?error=conflict`);
  }
  if (result === "NOT_FOUND" || result === "ALREADY") {
    redirect(`/hr/shifts/${app.shiftId}?error=shift_closed`);
  }
  if (result === "HIRED") await notifyHired(appId);
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function rejectApplicant(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) return;
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({
    where: { id: appId },
    include: { shift: true },
  });
  const allowed = app && app.shift.orgId === ctx.org.id;
  if (!allowed || !app) return;
  // Атомарная проверка status: "PENDING" — не перезаписывает параллельный HIRED
  await prisma.application.updateMany({
    where: { id: appId, status: "PENDING" },
    data: { status: "REJECTED" },
  });
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

export async function releaseApplicant(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) return;
  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app) return;

  const res = await releaseHire(appId, user.id, ctx.org.id);
  if (res === "RELEASED") {
    await notifyHireReleased(appId);
  }
  revalidatePath(`/hr/shifts/${app.shiftId}`);
}

/**
 * Приглашение рекомендованного сотрудника (из аккредитованного агентства или
 * самостоятельно зарегистрированного рядом) прямо из карточки смены отеля.
 */
export async function inviteRecommendedWorker(
  formData: FormData,
): Promise<{ ok: boolean; kind?: "agency_notified" | "invited" | "already_exists" }> {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) return { ok: false };

  const shiftId = String(formData.get("shiftId") ?? "").trim();
  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!shiftId || !workerId) return { ok: false };

  const [shift, targetWorker] = await Promise.all([
    prisma.shift.findFirst({
      where: { id: shiftId, orgId: ctx.org.id, status: "OPEN" },
    }),
    prisma.user.findFirst({
      where: { id: workerId, role: "WORKER" },
      select: {
        id: true,
        email: true,
        name: true,
        consentedAt: true,
        workerProfile: { select: { isLookingForWork: true } },
      },
    }),
  ]);
  if (!shift || !targetWorker) return { ok: false };
  // M-5: запрещаем приглашать на истёкшую или полностью укомплектованную смену
  if (isShiftExpired(shift) || shift.hiredCount >= shift.headcount) {
    return { ok: false };
  }
  // Запрещаем самоприглашение участника команды отеля
  const selfOrgMember = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: workerId, orgId: ctx.org.id } },
    select: { userId: true },
  });
  if (selfOrgMember || workerId === shift.hrId) return { ok: false };

  // Проверяем допуск СБ и ЧС отеля — нельзя пригласить заблокированного исполнителя
  const elig = await checkWorkerEligibility(ctx.org.id, workerId);
  if (!elig.allowed) return { ok: false };

  // Всегда определяем агентство по БД (не доверяя клиентскому полю source),
  // чтобы для агентских сотрудников корректно подхватывать agencyId и маршрут приглашения.
  let agencyId: string | null = null;
  if (shift.orgId) {
    const accredited = await prisma.hotelAgencyLink.findMany({
      where: { clientOrgId: shift.orgId, active: true },
      select: { agencyOrgId: true },
    });
    const rep = accredited.length
      ? await prisma.representation.findFirst({
          where: {
            workerId,
            status: "ACTIVE",
            agencyId: { in: accredited.map((a) => a.agencyOrgId) },
          },
        })
      : await prisma.representation.findFirst({
          where: { workerId, status: "ACTIVE" },
        });
    agencyId = rep?.agencyId ?? null;
  }

  // C-6: техническая заглушка (@agency.horecago.local) не имеет личного кабинета и не может принять
  // приглашение сама — уведомляем её HR-агентство подать этого сотрудника на смену вместо блокировки заявки.
  if (isAgencyPlaceholderEmail(targetWorker.email) && agencyId) {
    const agencyMembers = await prisma.membership.findMany({
      where: { orgId: agencyId },
      select: { userId: true },
    });
    const workerLabel = targetWorker.name?.trim() || "сотрудника из вашей базы";
    const hourBucket = Math.floor(Date.now() / 3_600_000);
    await Promise.all(
      agencyMembers.map((m) =>
        notify(m.userId, {
          kind: "SHIFT_INVITED",
          title: `Запрос сотрудника от «${ctx.org.name}»: ${workerLabel}`,
          body: `Отель просит подать ${workerLabel} на смену «${shift.title}». Откройте раздел «Смены», чтобы назначить кандидата.`,
          url: "/agency/shifts",
          buttonText: "Открыть смены",
          dedupeKey: `AGENCY_WORKER_REQUEST:${m.userId}:${shift.id}:${workerId}:${hourBucket}`,
        }).catch(() => {}),
      ),
    );
    revalidatePath(`/hr/shifts/${shift.id}`);
    return { ok: true, kind: "agency_notified" };
  }

  // 152-ФЗ (M-5): самостоятельного работника (без ACTIVE-агентства) можно приглашать только при наличии согласия и открытого профиля
  if (!agencyId && (!targetWorker.consentedAt || !targetWorker.workerProfile?.isLookingForWork)) {
    return { ok: false };
  }

  // Атомарная запись без TOCTOU-перезаписи параллельной HIRED или PENDING заявки (C-2)
  const createdOrReopened = await prisma.$transaction(async (tx): Promise<boolean> => {
    const updated = await tx.application.updateMany({
      where: {
        shiftId: shift.id,
        workerId,
        status: "REJECTED",
      },
      data: {
        status: "PENDING",
        initiator: "HR",
        agencyId,
        quotedHourlyRate: shift.hourlyRate,
        payoutChannel: agencyId ? "AGENCY" : "JUMP_DIRECT",
      },
    });
    if (updated.count > 0) return true;

    const existing = await tx.application.findUnique({
      where: { shiftId_workerId: { shiftId: shift.id, workerId } },
      select: { status: true },
    });
    if (existing) return false;

    try {
      await tx.application.create({
        data: {
          shiftId: shift.id,
          workerId,
          agencyId,
          quotedHourlyRate: shift.hourlyRate,
          initiator: "HR",
          status: "PENDING",
          payoutChannel: agencyId ? "AGENCY" : "JUMP_DIRECT",
        },
      });
      return true;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "P2002") return false;
      throw err;
    }
  });

  if (!createdOrReopened) return { ok: true, kind: "already_exists" };

  // 152-ФЗ: НЕ создаём WorkerOrgClearance до согласия исполнителя на смену,
  // чтобы отель не получал доступ к паспорту/сканам по одному клику «Пригласить».

  await notify(workerId, {
    kind: "SHIFT_INVITED",
    title: `Приглашение на смену от «${ctx.org.name}»`,
    body: `${shift.title} — откройте смену, чтобы принять или отклонить приглашение.`,
    url: `/shift/${shift.id}`,
    buttonText: "Открыть смену",
  }).catch(() => {});

  revalidatePath(`/hr/shifts/${shift.id}`);
  return { ok: true, kind: "invited" };
}
