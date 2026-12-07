"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { checkWorkerEligibility, isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";
import { revokeRepresentation } from "@/lib/domain/representation";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";
import { syncContractorToJump } from "@/lib/domain/jump-finance";
import { geocodeAddress } from "@/lib/domain/geo";
import { buildHourlyRange } from "@/lib/domain/shift-time";
import { cityKeyOf } from "@/lib/domain/city";
import { createNotification } from "@/lib/domain/notifications";
import { notify } from "@/lib/domain/notify";
import { notifyNewApplication } from "@/lib/domain/application-notice";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";
import { normalizePhone, parseCoord } from "@/lib/format";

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
  if (
    !shift ||
    shift.status !== "OPEN" ||
    shift.shiftEnd.getTime() <= Date.now() ||
    shift.hiredCount >= shift.headcount
  ) {
    redirect("/agency/shifts?error=shift_closed");
  }

  // Независимое HR-агентство может подавать кандидатов на любую открытую смену
  // рынка (как от аккредитованных партнёров, так и от новых отелей/ресторанов).
  if (shift.orgId) {
    const existingLink = await prisma.hotelAgencyLink.findUnique({
      where: {
        clientOrgId_agencyOrgId: {
          clientOrgId: shift.orgId,
          agencyOrgId: agencyId,
        },
      },
    });
    if (existingLink && !existingLink.active) {
      redirect("/agency/shifts?error=not_accredited");
    }
  }

  let workerId = existingWorkerId;
  let resolvedName = quickName;
  let resolvedPhone = quickPhone;
  let isNewQuickWorker = false;

  if (!workerId) {
    if (!quickName || !quickPhone) {
      redirect("/agency/shifts?error=missing_worker");
    }
    // Ищем работника по ИНН или телефону, чтобы не плодить дубли и не обходить ЧС
    const existingWorker = await prisma.user.findFirst({
      where: {
        role: "WORKER",
        OR: [
          ...(inn ? [{ workerProfile: { inn } }] : []),
          { phone: quickPhone },
        ],
      },
      include: {
        representations: { where: { agencyId, status: "ACTIVE" }, select: { agencyId: true } },
      },
    });

    if (existingWorker) {
      const isAlreadyOurs = existingWorker.representations.length > 0;
      const isSynthetic = existingWorker.email.endsWith("@agency.horecago.local");
      // 152-ФЗ: если это самостоятельный зарегистрированный работник не из нашей базы —
      // не привязываем его насильно и не переписываем профиль, а отправляем запрос на согласие.
      if (!isAlreadyOurs && !isSynthetic) {
        const agencyOrg = await prisma.org.findUnique({
          where: { id: agencyId },
          select: { name: true },
        });
        await prisma.representation.upsert({
          where: { workerId_agencyId: { workerId: existingWorker.id, agencyId } },
          update: { status: "PENDING" },
          create: { workerId: existingWorker.id, agencyId, status: "PENDING" },
        });
        await createNotification({
          userId: existingWorker.id,
          kind: "AGENCY_INVITE",
          title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
          body: "Агентство хочет добавить вас в свою базу и подавать на смены. Подтвердите или отклоните запрос в профиле.",
          url: "/profile",
        }).catch(() => {});
        revalidatePath("/agency/workers");
        redirect("/agency/shifts?ok=worker_invited");
      }
      workerId = existingWorker.id;
      resolvedName = existingWorker.name || quickName;
      resolvedPhone = existingWorker.phone || quickPhone;
    } else {
      isNewQuickWorker = true;
      const syntheticEmail = `w.${quickPhone.replace(/\D/g, "")}@agency.horecago.local`;
      const created = await prisma.user.upsert({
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
              hasMedBook: Boolean(medBookNumber),
            },
          },
        },
      });
      workerId = created.id;
      resolvedName = created.name || quickName;
      resolvedPhone = created.phone || quickPhone;
    }
  } else {
    const existingUser = await prisma.user.findFirst({
      where: { id: workerId, role: "WORKER" },
      include: {
        representations: { where: { agencyId, status: "ACTIVE" }, select: { agencyId: true } },
      },
    });
    if (!existingUser) {
      redirect("/agency/shifts?error=missing_worker");
    }
    // 152-ФЗ: самостоятельного исполнителя без активного согласия с агентством нельзя подавать без его подтверждения
    if (existingUser.representations.length === 0) {
      const agencyOrg = await prisma.org.findUnique({
        where: { id: agencyId },
        select: { name: true },
      });
      await prisma.representation.upsert({
        where: { workerId_agencyId: { workerId: existingUser.id, agencyId } },
        update: { status: "PENDING" },
        create: { workerId: existingUser.id, agencyId, status: "PENDING" },
      });
      await createNotification({
        userId: existingUser.id,
        kind: "AGENCY_INVITE",
        title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
        body: `Агентство хочет предложить вам смену «${shift.title}». Подтвердите сотрудничество в профиле.`,
        url: "/profile",
      }).catch(() => {});
      revalidatePath("/agency/workers");
      redirect("/agency/shifts?ok=worker_invited");
    }
    resolvedName = existingUser.name || "";
    resolvedPhone = existingUser.phone || "";
  }

  // Сначала проверяем допуск СБ / ЧС и отсутствие чужой заявки — ДО любых мутаций БД!
  if (shift.orgId) {
    const eligibility = await checkWorkerEligibility(shift.orgId, workerId);
    if (!eligibility.allowed) {
      const msg = encodeURIComponent(eligibility.reason || "Кандидат заблокирован отелем");
      redirect(`/agency/shifts?error=blocked&msg=${msg}`);
    }
  }

  const existingApp = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId: shift.id, workerId } },
    select: { status: true, agencyId: true },
  });
  if (existingApp && existingApp.status === "HIRED") {
    redirect("/agency/shifts?error=already_hired");
  }
  if (existingApp && existingApp.status === "PENDING" && existingApp.agencyId !== agencyId) {
    redirect("/agency/shifts?error=already_applied");
  }

  // Привязываем к пулу агентства (для нового быстрого работника) и добавляем навык по позиции смены
  if (isNewQuickWorker) {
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
  }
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

  // Создаём (или обновляем) заявку на смену
  const submittedApp = await prisma.application.upsert({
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

  // Создаём запись ожидания СБ при первом заходе; если ранее был возврат на доработку (REVISION) —
  // возвращаем кандидата в очередь PENDING на повторную проверку СБ.
  if (shift.orgId) {
    const existingClearance = await prisma.workerOrgClearance.findUnique({
      where: { orgId_workerId: { orgId: shift.orgId, workerId } },
      select: { sbStatus: true },
    });
    if (!existingClearance) {
      await prisma.workerOrgClearance.create({
        data: {
          orgId: shift.orgId,
          workerId,
          sbStatus: "PENDING",
          listStatus: "NONE",
        },
      });
    } else if (existingClearance.sbStatus === "REVISION") {
      await prisma.workerOrgClearance.update({
        where: { orgId_workerId: { orgId: shift.orgId, workerId } },
        data: { sbStatus: "PENDING", sbReason: null },
      });
    }
  }

  await notifyNewApplication(submittedApp.id).catch(() => {});
  if (shift.orgId) {
    await notifySecurityPending({
      orgId: shift.orgId,
      workerId,
      shiftTitle: shift.title,
    }).catch(() => {});
  }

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
  const rawEmail = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 160);
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null;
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
        ...(email ? [{ email }] : []),
        ...(inn ? [{ workerProfile: { inn } }] : []),
        { phone },
      ],
    },
    include: {
      representations: { where: { agencyId, status: "ACTIVE" }, select: { agencyId: true } },
    },
  });

  // 152-ФЗ: если это уже существующий самостоятельный работник (не из нашей базы и не синтетический аккаунт),
  // не перезаписываем его профиль и не открываем паспорт без согласия — шлём запрос на подтверждение.
  if (worker && worker.representations.length === 0 && !worker.email.endsWith("@agency.horecago.local")) {
    const agencyOrg = await prisma.org.findUnique({
      where: { id: agencyId },
      select: { name: true },
    });
    await prisma.representation.upsert({
      where: { workerId_agencyId: { workerId: worker.id, agencyId } },
      update: { status: "PENDING" },
      create: { workerId: worker.id, agencyId, status: "PENDING" },
    });
    await notify(worker.id, {
      kind: "AGENCY_INVITE",
      title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
      body: "Агентство хочет добавить вас в свою базу и подавать на смены. Подтвердите или отклоните запрос в разделе «Профиль».",
      url: "/profile",
      buttonText: "Открыть профиль",
    }).catch(() => {});
    revalidatePath("/agency/workers");
    redirect("/agency/workers?ok=invited_worker&tab=invited");
  }

  let createdNewWithEmail = false;
  if (!worker) {
    const emailTakenByOtherRole = email
      ? Boolean(await prisma.user.findUnique({ where: { email }, select: { id: true } }))
      : false;
    const targetEmail =
      email && !emailTakenByOtherRole
        ? email
        : `w.${phone.replace(/\D/g, "")}@agency.horecago.local`;
    createdNewWithEmail = Boolean(email && !emailTakenByOtherRole);
    const created = await prisma.user.upsert({
      where: { email: targetEmail },
      update: { name, phone },
      create: {
        email: targetEmail,
        name,
        phone,
        role: "WORKER",
        emailVerifiedAt: new Date(),
      },
    });
    worker = { ...created, representations: [] };
  } else if (name && worker.name !== name) {
    const updated = await prisma.user.update({
      where: { id: worker.id },
      data: { name },
    });
    worker = { ...updated, representations: worker.representations };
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

  const positionIdsRaw = formData
    .getAll("positionIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  const singlePositionId = Number(formData.get("positionId") ?? 0);
  const positionIds =
    positionIdsRaw.length > 0
      ? Array.from(new Set(positionIdsRaw))
      : singlePositionId > 0
        ? [singlePositionId]
        : [];

  for (const pid of positionIds) {
    await prisma.workerSkill.upsert({
      where: { workerId_positionId: { workerId: worker.id, positionId: pid } },
      update: {},
      create: { workerId: worker.id, positionId: pid },
    });
  }

  if (createdNewWithEmail) {
    const agencyOrg = await prisma.org.findUnique({
      where: { id: agencyId },
      select: { name: true },
    });
    await notify(worker.id, {
      kind: "AGENCY_INVITE",
      title: `HR-агентство «${agencyOrg?.name || "Агентство"}» добавило вас в базу Horeca.tech`,
      body: "Войдите в личный кабинет по этой почте, проверьте свои данные и подтвердите согласие на обработку персональных данных (152-ФЗ) в разделе «Профиль».",
      url: "/profile",
      buttonText: "Открыть личный кабинет",
    }).catch(() => {});
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=added");
}

/**
 * Редактирование карточки сотрудника в базе HR-агентства.
 */
export async function updateAgencyWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  const rep = await prisma.representation.findUnique({
    where: { workerId_agencyId: { workerId, agencyId } },
  });
  if (!rep || rep.status !== "ACTIVE") {
    redirect("/agency/workers");
  }

  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  const rawEmail = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 160);
  const nextEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null;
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
  const rawNpdStatus = String(formData.get("npdStatus") ?? "").trim();
  const jumpContractorIdInput =
    String(formData.get("jumpContractorId") ?? "").trim().slice(0, 80) || undefined;

  if (name.length < 2 || phone.length < 7) {
    redirect("/agency/workers?error=missing_fields");
  }

  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  let npdStatus: string | undefined =
    rawNpdStatus === "ACTIVE" || rawNpdStatus === "INACTIVE" ? rawNpdStatus : undefined;
  let jumpContractorId: string | undefined = jumpContractorIdInput;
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

  let emailUpdate: { email: string } | Record<string, never> = {};
  if (nextEmail) {
    const currentWorker = await prisma.user.findUnique({
      where: { id: workerId },
      select: { email: true },
    });
    if (currentWorker && currentWorker.email.endsWith("@agency.horecago.local")) {
      const taken = await prisma.user.findUnique({
        where: { email: nextEmail },
        select: { id: true },
      });
      if (!taken) {
        emailUpdate = { email: nextEmail };
      }
    }
  }

  await prisma.user.update({
    where: { id: workerId },
    data: {
      name,
      ...(phone.length >= 7 ? { phone } : {}),
      ...emailUpdate,
    },
  });

  await prisma.workerProfile.upsert({
    where: { userId: workerId },
    update: {
      city,
      cityKey: cityKeyOf(city),
      homeAddress,
      homeLat: homeAddress ? homeLat : null,
      homeLng: homeAddress ? homeLng : null,
      metro,
      birthDate,
      inn,
      passportSeries,
      passportNumber,
      medBookNumber,
      hasMedBook,
      ...(npdStatus ? { npdStatus } : {}),
      ...(jumpContractorId ? { jumpContractorId } : {}),
    },
    create: {
      userId: workerId,
      city,
      cityKey: cityKeyOf(city),
      homeAddress,
      homeLat,
      homeLng,
      metro,
      birthDate,
      inn,
      passportSeries,
      passportNumber,
      medBookNumber,
      hasMedBook,
      npdStatus: npdStatus ?? null,
      jumpContractorId: jumpContractorId ?? null,
      isLookingForWork: true,
    },
  });

  const positionsSubmitted = formData.get("positionsSubmitted") === "1";
  const editPositionIds = Array.from(
    new Set(
      formData
        .getAll("positionIds")
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );
  if (positionsSubmitted) {
    await prisma.workerSkill.deleteMany({ where: { workerId } });
    if (editPositionIds.length > 0) {
      await prisma.workerSkill.createMany({
        data: editPositionIds.map((pid) => ({ workerId, positionId: pid })),
      });
    }
  } else if (positionId > 0) {
    await prisma.workerSkill.upsert({
      where: { workerId_positionId: { workerId, positionId } },
      update: {},
      create: { workerId, positionId },
    });
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=updated");
}

/**
 * Удаляет сотрудника из базы агентства (отзывает представление).
 */
export async function removeAgencyWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  await revokeRepresentation(workerId, agencyId);

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=removed");
}

/**
 * Отправляет самостоятельно зарегистрированному исполнителю запрос на вступление в базу агентства
 * (152-ФЗ: доступ к контактам и документам открывается только после подтверждения работника в /profile).
 */
export async function adoptSelfRegisteredWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  const [worker, agencyOrg, existingRep] = await Promise.all([
    prisma.user.findFirst({
      where: { id: workerId, role: "WORKER" },
      select: { id: true },
    }),
    prisma.org.findUnique({ where: { id: agencyId }, select: { name: true } }),
    prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId, agencyId } },
      select: { status: true },
    }),
  ]);
  if (!worker) redirect("/agency/workers");

  if (existingRep?.status !== "ACTIVE") {
    await prisma.representation.upsert({
      where: { workerId_agencyId: { workerId: worker.id, agencyId } },
      update: { status: "PENDING" },
      create: {
        workerId: worker.id,
        agencyId,
        status: "PENDING",
      },
    });

    await createNotification({
      userId: worker.id,
      kind: "AGENCY_INVITE",
      title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
      body: "Агентство хочет добавить вас в свою базу и предлагать смены. Подтвердите или отклоните запрос в разделе «Профиль».",
      url: "/profile",
    }).catch(() => {});
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=invited_worker");
}

/**
 * Повторно отправляет сотруднику уведомление и письмо с просьбой подтвердить
 * добавление в базу HR-агентства (152-ФЗ).
 */
export async function remindPendingWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers?tab=invited");

  const [rep, agencyOrg] = await Promise.all([
    prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId, agencyId } },
      select: { status: true },
    }),
    prisma.org.findUnique({ where: { id: agencyId }, select: { name: true } }),
  ]);

  if (rep?.status === "PENDING") {
    await notify(workerId, {
      kind: "AGENCY_INVITE",
      title: `Напоминание от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
      body: "Агентство ждёт вашего подтверждения на добавление в свою базу персонала. Откройте раздел «Профиль» и подтвердите или отклоните запрос.",
      url: "/profile",
      buttonText: "Открыть профиль",
    }).catch(() => {});
  }

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=reminded&tab=invited");
}

/**
 * Удаляет отправленное email-приглашение сотрудника из списка приглашений агентства.
 */
export async function deleteAgencyInvite(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");
  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const inviteId = String(formData.get("inviteId") ?? "").trim();
  if (!inviteId) redirect("/agency/workers?tab=invited");

  await prisma.agencyInvite.deleteMany({
    where: { id: inviteId, agencyId },
  });

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=removed&tab=invited");
}
