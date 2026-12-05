"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { checkWorkerEligibility, isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";
import { syncContractorToJump } from "@/lib/domain/jump-finance";
import { geocodeAddress } from "@/lib/domain/geo";
import { buildHourlyRange } from "@/lib/domain/shift-time";
import { cityKeyOf } from "@/lib/domain/city";

function normalizePhone(raw: string): string {
  return raw.replace(/[^\d+]/g, "").slice(0, 20);
}

function parseCoord(raw: FormDataEntryValue | null): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/**
 * Подача кандидата от HR-агентства на смену отеля:
 * - работает с существующим работником пула агентства, с самостоятельно
 *   зарегистрированным работником рядом (подключая к заявке), а также через
 *   быстрый ввод с автоподтягиванием Jump/ФНС и адресом проживания;
 * - проверяет допуск СБ и Чёрный список отеля (если забанен — блокирует подачу);
 * - фиксирует предложенную ставку `quotedHourlyRate` для сравнения у HR отеля.
 */
export async function submitAgencyCandidate(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const shiftId = String(formData.get("shiftId") ?? "");
  const existingWorkerId = String(formData.get("workerId") ?? "").trim();
  const quickName = String(formData.get("quickName") ?? "").trim();
  const quickPhone = normalizePhone(String(formData.get("quickPhone") ?? ""));
  const birthDate = String(formData.get("birthDate") ?? "").trim().slice(0, 10) || null;
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
  const homeAddress = String(formData.get("homeAddress") ?? "").trim().slice(0, 200) || null;
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));
  const jumpContractorId = String(formData.get("jumpContractorId") ?? "").trim().slice(0, 80) || null;
  const rawNpdStatus = String(formData.get("npdStatus") ?? "").trim();
  let npdStatus: string | null =
    rawNpdStatus === "ACTIVE" || rawNpdStatus === "INACTIVE" ? rawNpdStatus : null;
  const quotedHourlyRate = Math.max(100, Number(formData.get("quotedHourlyRate") ?? 0));
  const note = String(formData.get("note") ?? "").trim() || null;

  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift || !shift.orgId || shift.status !== "OPEN") {
    redirect("/agency/shifts?error=shift_closed");
  }

  const link = await prisma.hotelAgencyLink.findUnique({
    where: {
      clientOrgId_agencyOrgId: {
        clientOrgId: shift.orgId,
        agencyOrgId: agencyId,
      },
    },
  });
  if (!link || !link.active) {
    redirect("/agency/shifts?error=not_accredited");
  }

  let workerId = existingWorkerId;
  let resolvedName = quickName;
  let resolvedPhone = quickPhone;

  if (!workerId) {
    if (!quickName || !quickPhone) {
      redirect("/agency/shifts?error=missing_worker");
    }
    // Ищем работника по ИНН или телефону, чтобы не плодить дубли и не обходить ЧС
    let worker = await prisma.user.findFirst({
      where: {
        role: "WORKER",
        OR: [
          ...(inn ? [{ workerProfile: { inn } }] : []),
          { phone: quickPhone },
        ],
      },
    });

    if (!worker) {
      const syntheticEmail = `w.${quickPhone.replace(/\D/g, "")}@agency.horecago.local`;
      worker = await prisma.user.upsert({
        where: { email: syntheticEmail },
        update: { name: quickName, phone: quickPhone },
        create: {
          email: syntheticEmail,
          name: quickName,
          phone: quickPhone,
          role: "WORKER",
          emailVerifiedAt: new Date(),
          workerProfile: {
            create: {
              isLookingForWork: true,
              hasMedBook: true,
            },
          },
        },
      });
    }

    workerId = worker.id;
    resolvedName = worker.name || quickName;
    resolvedPhone = worker.phone || quickPhone;
  } else {
    const existingUser = await prisma.user.findUnique({
      where: { id: workerId },
      select: { name: true, phone: true },
    });
    if (existingUser) {
      resolvedName = existingUser.name || "";
      resolvedPhone = existingUser.phone || "";
    }
  }

  // Привязываем к пулу агентства и добавляем навык по позиции смены
  await prisma.representation.upsert({
    where: { workerId_agencyId: { workerId, agencyId } },
    update: { status: "ACTIVE", activatedAt: new Date() },
    create: {
      workerId,
      agencyId,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  await prisma.workerSkill.upsert({
    where: { workerId_positionId: { workerId, positionId: shift.positionId } },
    update: {},
    create: { workerId, positionId: shift.positionId },
  });

  // Геокодируем адрес проживания, если координаты не пришли из подсказки
  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, shift.city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  // Если передан валидный ИНН — синхронизируем статус НПД / Jump
  let syncedJumpId = jumpContractorId;
  if (inn && validateRussianInn(inn)) {
    const jumpRes = await syncContractorToJump({
      fullName: resolvedName || "Исполнитель",
      phone: resolvedPhone,
      inn,
      birthDate,
      passportSeries,
      passportNumber,
      homeAddress,
    });
    if (jumpRes.npdStatus !== "UNKNOWN") npdStatus = jumpRes.npdStatus;
    if (jumpRes.contractorId) syncedJumpId = jumpRes.contractorId;
  }

  // Сохраняем реквизиты и адрес проживания в профиль
  if (
    inn ||
    birthDate ||
    passportSeries ||
    passportNumber ||
    medBookNumber ||
    homeAddress ||
    npdStatus ||
    syncedJumpId
  ) {
    await prisma.workerProfile.upsert({
      where: { userId: workerId },
      update: {
        ...(inn ? { inn } : {}),
        ...(birthDate ? { birthDate } : {}),
        ...(passportSeries ? { passportSeries } : {}),
        ...(passportNumber ? { passportNumber } : {}),
        ...(medBookNumber ? { medBookNumber, hasMedBook: true } : {}),
        ...(homeAddress ? { homeAddress } : {}),
        ...(homeLat !== null ? { homeLat } : {}),
        ...(homeLng !== null ? { homeLng } : {}),
        ...(npdStatus ? { npdStatus } : {}),
        ...(syncedJumpId ? { jumpContractorId: syncedJumpId } : {}),
      },
      create: {
        userId: workerId,
        city: shift.city || "Москва",
        cityKey: cityKeyOf(shift.city || "Москва"),
        homeAddress,
        homeLat,
        homeLng,
        inn,
        birthDate,
        passportSeries,
        passportNumber,
        medBookNumber,
        hasMedBook: Boolean(medBookNumber),
        npdStatus,
        jumpContractorId: syncedJumpId,
      },
    });
  }

  // Жёсткая проверка Чёрного списка и отказа СБ отеля
  const eligibility = await checkWorkerEligibility(shift.orgId, workerId);
  if (!eligibility.allowed) {
    const msg = encodeURIComponent(eligibility.reason || "Кандидат заблокирован отелем");
    redirect(`/agency/shifts?error=blocked&msg=${msg}`);
  }

  // Создаём (или обновляем) заявку на смену
  await prisma.application.upsert({
    where: { shiftId_workerId: { shiftId: shift.id, workerId } },
    update: {
      agencyId,
      quotedHourlyRate,
      message: note,
      initiator: "AGENCY",
      status: "PENDING",
      payoutChannel: "AGENCY",
    },
    create: {
      shiftId: shift.id,
      workerId,
      agencyId,
      quotedHourlyRate,
      message: note,
      initiator: "AGENCY",
      status: "PENDING",
      payoutChannel: "AGENCY",
    },
  });

  // Создаём запись ожидания СБ, если работник впервые заходит в этот отель
  await prisma.workerOrgClearance.upsert({
    where: { orgId_workerId: { orgId: shift.orgId, workerId } },
    update: {},
    create: {
      orgId: shift.orgId,
      workerId,
      sbStatus: "PENDING",
      listStatus: "NONE",
    },
  });

  revalidatePath("/agency/shifts");
  revalidatePath("/agency/workers");
  revalidatePath(`/hr/shifts/${shift.id}`);
  revalidatePath("/hr/security");
  redirect("/agency/shifts?ok=submitted");
}

/**
 * Создание новой смены со стороны HR-агентства.
 */
export async function createAgencyShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const clientOrgId = String(formData.get("clientOrgId") ?? "").trim();
  const departmentId = String(formData.get("departmentId") ?? "").trim() || null;
  const positionId = Number(formData.get("positionId"));
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || "Смена создана HR-агентством";
  const dateStr = String(formData.get("date") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "09:00").trim();
  const endTime = String(formData.get("endTime") ?? "20:00").trim();
  const headcount = Math.max(1, Math.min(50, Number(formData.get("headcount") ?? 1)));
  const hourlyRate = Math.max(100, Number(formData.get("hourlyRate") ?? 550));

  if (!clientOrgId || !positionId || !title || !dateStr) {
    redirect("/agency/shifts?error=invalid_shift");
  }

  const link = await prisma.hotelAgencyLink.findUnique({
    where: {
      clientOrgId_agencyOrgId: { clientOrgId, agencyOrgId: agencyId },
    },
    include: { clientOrg: true },
  });
  if (!link || !link.active) {
    redirect("/agency/shifts?error=not_accredited");
  }

  const { shiftStart, shiftEnd } = buildHourlyRange(dateStr, startTime, endTime);
  const hours = plannedHoursOf({ kind: "HOURLY", shiftStart, shiftEnd, workHoursPerDay: null });
  const payment = Math.round(hourlyRate * hours);
  const urgent = isUrgentShift(shiftStart, new Date());

  const address = link.clientOrg.address || "По адресу отеля";
  const city = link.clientOrg.city || "Москва";
  let lat = link.clientOrg.lat;
  let lng = link.clientOrg.lng;
  if (lat === null || lng === null) {
    const geo = await geocodeAddress(address, city);
    if (geo) {
      lat = geo.lat;
      lng = geo.lng;
    }
  }

  await prisma.shift.create({
    data: {
      hrId: user.id,
      orgId: clientOrgId,
      departmentId,
      positionId,
      title,
      description,
      hourlyRate,
      payment,
      isUrgent: urgent,
      visibility: "AGENCIES_ONLY",
      status: "OPEN",
      headcount,
      shiftStart,
      shiftEnd,
      kind: "HOURLY",
      address,
      lat,
      lng,
      city,
      cityKey: cityKeyOf(city),
    },
  });

  revalidatePath("/agency/shifts");
  revalidatePath("/hr");
  redirect("/agency/shifts?ok=shift_created");
}

/**
 * Быстрое добавление сотрудника в базу HR-агентства с автоподтягиванием Jump/ФНС
 * и сохранением адреса места жительства + координат для гео-подбора.
 */
export async function addAgencyWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  const positionId = Number(formData.get("positionId") ?? 0);
  const city = String(formData.get("city") ?? "Москва").trim().slice(0, 80) || "Москва";
  const homeAddress = String(formData.get("homeAddress") ?? "").trim().slice(0, 200) || null;
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));
  const metro = String(formData.get("metro") ?? "").trim().slice(0, 120) || null;
  const birthDate = String(formData.get("birthDate") ?? "").trim().slice(0, 10) || null;
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
  const hasMedBook = Boolean(formData.get("hasMedBook")) || Boolean(medBookNumber);
  const jumpContractorIdInput = String(formData.get("jumpContractorId") ?? "").trim().slice(0, 80) || null;
  const rawNpdStatus = String(formData.get("npdStatus") ?? "").trim();
  let npdStatus: string | null =
    rawNpdStatus === "ACTIVE" || rawNpdStatus === "INACTIVE" ? rawNpdStatus : null;

  if (name.length < 2 || phone.length < 7) {
    redirect("/agency/workers?error=missing_fields");
  }

  // Геокодируем адрес проживания, если координаты не пришли из автоподсказки
  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  // Синхронизируем с Jump.Finance и проверяем ФНС НПД при валидном ИНН
  let jumpContractorId = jumpContractorIdInput;
  if (inn && validateRussianInn(inn)) {
    const jumpRes = await syncContractorToJump({
      fullName: name,
      phone,
      inn,
      birthDate,
      passportSeries,
      passportNumber,
      homeAddress,
    });
    if (jumpRes.npdStatus !== "UNKNOWN") npdStatus = jumpRes.npdStatus;
    if (jumpRes.contractorId) jumpContractorId = jumpRes.contractorId;
  }

  let worker = await prisma.user.findFirst({
    where: {
      role: "WORKER",
      OR: [
        ...(inn ? [{ workerProfile: { inn } }] : []),
        { phone },
      ],
    },
  });

  if (!worker) {
    const syntheticEmail = `w.${phone.replace(/\D/g, "")}@agency.horecago.local`;
    worker = await prisma.user.upsert({
      where: { email: syntheticEmail },
      update: { name, phone },
      create: {
        email: syntheticEmail,
        name,
        phone,
        role: "WORKER",
        emailVerifiedAt: new Date(),
      },
    });
  } else if (name && worker.name !== name) {
    worker = await prisma.user.update({
      where: { id: worker.id },
      data: { name },
    });
  }

  await prisma.workerProfile.upsert({
    where: { userId: worker.id },
    update: {
      city,
      cityKey: cityKeyOf(city),
      hasMedBook,
      ...(homeAddress ? { homeAddress } : {}),
      ...(homeLat !== null ? { homeLat } : {}),
      ...(homeLng !== null ? { homeLng } : {}),
      ...(metro ? { metro } : {}),
      ...(birthDate ? { birthDate } : {}),
      ...(inn ? { inn } : {}),
      ...(passportSeries ? { passportSeries } : {}),
      ...(passportNumber ? { passportNumber } : {}),
      ...(medBookNumber ? { medBookNumber } : {}),
      ...(npdStatus ? { npdStatus } : {}),
      ...(jumpContractorId ? { jumpContractorId } : {}),
    },
    create: {
      userId: worker.id,
      city,
      cityKey: cityKeyOf(city),
      homeAddress,
      homeLat,
      homeLng,
      metro,
      birthDate,
      isLookingForWork: true,
      hasMedBook,
      inn,
      passportSeries,
      passportNumber,
      medBookNumber,
      npdStatus,
      jumpContractorId,
    },
  });

  await prisma.representation.upsert({
    where: { workerId_agencyId: { workerId: worker.id, agencyId } },
    update: { status: "ACTIVE", activatedAt: new Date() },
    create: {
      workerId: worker.id,
      agencyId,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });

  if (positionId > 0) {
    await prisma.workerSkill.upsert({
      where: { workerId_positionId: { workerId: worker.id, positionId } },
      update: {},
      create: { workerId: worker.id, positionId },
    });
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=added");
}

/**
 * Добавляет самостоятельно зарегистрированного исполнителя в базу агентства в 1 клик.
 */
export async function adoptSelfRegisteredWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  const worker = await prisma.user.findFirst({
    where: { id: workerId, role: "WORKER" },
    select: { id: true },
  });
  if (!worker) redirect("/agency/workers");

  await prisma.representation.upsert({
    where: { workerId_agencyId: { workerId: worker.id, agencyId } },
    update: { status: "ACTIVE", activatedAt: new Date() },
    create: {
      workerId: worker.id,
      agencyId,
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=adopted");
}
