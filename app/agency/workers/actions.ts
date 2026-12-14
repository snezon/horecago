"use server";

import { randomBytes } from "crypto";
import { unlink } from "fs/promises";
import path from "path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireAgencyContext, logNonCriticalError } from "@/lib/guards";
import { agencyWorkerFormSchema } from "@/lib/validation/primitives";
import { revokeRepresentation } from "@/lib/domain/representation";
import { validateRussianInn } from "@/lib/domain/verification";
import { syncContractorToJump } from "@/lib/domain/jump-finance";
import { geocodeAddress } from "@/lib/domain/geo";
import { cityKeyOf } from "@/lib/domain/city";
import { reindexWorker } from "@/lib/domain/worker-index";
import { isAdmin } from "@/lib/domain/access";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { notify } from "@/lib/domain/notify";
import { isAgencyPlaceholderEmail, isSyntheticEmail, parseCoord } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";
import { getUploadsDir } from "@/lib/uploads";
import { resubmitRevisionClearances } from "@/lib/domain/clearances";

function parseAgencyWorkerTaxStatus(raw: FormDataEntryValue | null): "NPD" | "GPH_TK" | "IP" | "IP_NPD" {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === "GPH_TK") return "GPH_TK";
  if (v === "IP") return "IP";
  if (v === "IP_NPD") return "IP_NPD";
  return "NPD";
}

function parseWorkerFormData(formData: FormData) {
  return agencyWorkerFormSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    email: String(formData.get("email") ?? ""),
    city: String(formData.get("city") ?? "Москва"),
    homeAddress: String(formData.get("homeAddress") ?? ""),
    metro: String(formData.get("metro") ?? ""),
    birthDate: String(formData.get("birthDate") ?? ""),
    inn: String(formData.get("inn") ?? ""),
    passportSeries: String(formData.get("passportSeries") ?? ""),
    passportNumber: String(formData.get("passportNumber") ?? ""),
    medBookNumber: String(formData.get("medBookNumber") ?? ""),
    hasMedBook: Boolean(formData.get("hasMedBook")) || Boolean(String(formData.get("medBookNumber") ?? "").trim()),
    // FIN-5: npdStatus и jumpContractorId никогда не принимаем от клиента — только от серверного Jump.Finance
    jumpContractorId: "",
    npdStatus: "",
  });
}

/**
 * Быстрое добавление сотрудника в базу HR-агентства с автоподтягиванием Jump/ФНС
 * и сохранением адреса места жительства + координат для гео-подбора.
 */
export async function addAgencyWorker(formData: FormData) {
  const { user, agencyId } = await requireAgencyContext();

  const rl = checkRateLimit({
    key: `agency-worker-add:${agencyId}`,
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!rl.allowed) {
    redirect("/agency/workers?error=rate_limit");
  }

  const parsed = parseWorkerFormData(formData);
  if (!parsed.success) {
    redirect("/agency/workers?error=missing_fields");
  }
  const {
    name,
    phone,
    email,
    city,
    homeAddress,
    metro,
    birthDate,
    inn,
    passportSeries,
    passportNumber,
    medBookNumber,
    hasMedBook,
  } = parsed.data;
  let npdStatus = parsed.data.npdStatus;
  let jumpContractorId = parsed.data.jumpContractorId;
  const taxStatus = parseAgencyWorkerTaxStatus(formData.get("taxStatus"));
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));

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
      representations: {
        select: { agencyId: true, status: true, revokedAt: true },
      },
    },
  });

  const activeForThisAgency = worker?.representations.some(
    (r) => r.agencyId === agencyId && r.status === "ACTIVE",
  );
  const activeForOtherAgency = worker?.representations.some(
    (r) => r.agencyId !== agencyId && r.status === "ACTIVE",
  );
  const prevRepThisAgency = worker?.representations.find((r) => r.agencyId === agencyId);

  // 152-ФЗ и изоляция агентств: никогда не перехватываем чужих сотрудников (в т.ч. синтетических
  // @agency.horecago.local другого агентства) и не отправляем их ПДн в Jump до согласия.
  if (worker && !activeForThisAgency) {
    // C-6 + H-2: только техническая заглушка `@agency.horecago.local` не имеет ЛК и не может
    // подтвердить 152-ФЗ. Живые MiniApp-пользователи (`@miniapp.horecago.local`) получают запрос в ЛК!
    if (isAgencyPlaceholderEmail(worker.email)) {
      if (activeForOtherAgency) {
        redirect("/agency/workers?error=validation");
      }
      // Если это ранее удалённая агентская заглушка без активных связей — создаём новую запись, не перехватывая старую
      worker = null;
    }
  }
  if (worker && !activeForThisAgency) {
    // SEC-4: аккаунт без подтверждённой почты/верификации организации не может рассылать запросы существующим пользователям.
    // При подтверждённой почте (или org.verified) разрешаем слепой запрос согласия 152-ФЗ — ПДн скрыты в PENDING до согласия.
    const [agencyOrg, canRequestConsent] = await Promise.all([
      prisma.org.findUnique({
        where: { id: agencyId },
        select: { name: true, verified: true },
      }),
      canAccessSensitiveWorkerPii(user.id, agencyId),
    ]);
    if (!canRequestConsent) {
      redirect("/agency/workers?error=unverified_email");
    }
    // Если работник ранее явно отозвал согласие (<7 дней назад), не спамим повторным запросом
    const sevenDaysMs = 7 * 86_400_000;
    if (
      prevRepThisAgency?.status === "REVOKED" &&
      prevRepThisAgency.revokedAt &&
      Date.now() - prevRepThisAgency.revokedAt.getTime() < sevenDaysMs
    ) {
      redirect("/agency/workers?error=cooldown&tab=invited");
    }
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
    }).catch((err) => logNonCriticalError("agency.addWorker.notifyConsent", err));
    revalidatePath("/agency/workers");
    redirect("/agency/workers?ok=invited_worker&tab=invited");
  }

  // Геокодинг и синхронизация с Jump.Finance выполняются СТРОГО ПОСЛЕ проверки согласия 152-ФЗ
  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  if (inn && validateRussianInn(inn)) {
    // Синхронизируем с общим Jump.Finance только для верифицированных агентств (H-1)
    const agencyOrg = await prisma.org.findUnique({
      where: { id: agencyId },
      select: { verified: true },
    });
    if (agencyOrg?.verified) {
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
  }

  let createdNewWithEmail = false;
  if (!worker) {
    const emailBlocked =
      !email ||
      isAdmin(email) ||
      isSyntheticEmail(email) ||
      Boolean(await prisma.user.findUnique({ where: { email }, select: { id: true } }));
    // Случайный синтетический email исключает коллизию/перехват чужого сотрудника по старому номеру
    const targetEmail = !emailBlocked
      ? email!
      : `w.${randomBytes(8).toString("hex")}@agency.horecago.local`;
    createdNewWithEmail = !emailBlocked;
    const created = await prisma.user.create({
      data: {
        email: targetEmail,
        name,
        phone,
        role: "WORKER",
        emailVerifiedAt: null,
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

  const positionIdsRaw = formData
    .getAll("positionIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  const singlePositionId = Number(formData.get("positionId") ?? 0);
  const positionIds =
    positionIdsRaw.length > 0
      ? Array.from(new Set(positionIdsRaw))
      : Number.isInteger(singlePositionId) && singlePositionId > 0
        ? [singlePositionId]
        : [];

  await prisma.$transaction(async (tx) => {
    await tx.workerProfile.upsert({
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
        taxStatus,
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
        // Оффлайн-заглушка агентства без личного согласия 152-ФЗ не публикуется в общий каталог /workers
        isLookingForWork: false,
        hasMedBook,
        inn,
        passportSeries,
        passportNumber,
        medBookNumber,
        taxStatus,
        npdStatus,
        jumpContractorId,
      },
    });

    await tx.representation.upsert({
      where: { workerId_agencyId: { workerId: worker.id, agencyId } },
      update: { status: "ACTIVE", activatedAt: new Date() },
      create: {
        workerId: worker.id,
        agencyId,
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });

    for (const pid of positionIds) {
      await tx.workerSkill.upsert({
        where: { workerId_positionId: { workerId: worker.id, positionId: pid } },
        update: {},
        create: { workerId: worker.id, positionId: pid },
      });
    }
  });

  await reindexWorker(worker.id, city, metro).catch((err) =>
    logNonCriticalError("agency.addWorker.reindex", err),
  );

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
    }).catch((err) => logNonCriticalError("agency.addWorker.notifyNew", err));
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=added");
}

/**
 * Редактирование карточки сотрудника в базе HR-агентства.
 */
export async function updateAgencyWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers?error=missing_fields");

  const rep = await prisma.representation.findUnique({
    where: { workerId_agencyId: { workerId, agencyId } },
  });
  if (!rep || rep.status !== "ACTIVE") {
    redirect("/agency/workers?error=missing_fields");
  }

  const parsed = parseWorkerFormData(formData);
  if (!parsed.success) {
    redirect("/agency/workers?error=missing_fields");
  }
  const {
    name,
    phone,
    email: nextEmail,
    city,
    homeAddress,
    metro,
    birthDate,
    inn,
    passportSeries,
    passportNumber,
    medBookNumber,
    hasMedBook,
  } = parsed.data;
  let npdStatus: string | undefined = parsed.data.npdStatus ?? undefined;
  let jumpContractorId: string | undefined = parsed.data.jumpContractorId ?? undefined;
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));

  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  const currentWorker = await prisma.user.findUnique({
    where: { id: workerId },
    select: {
      email: true,
      telegramId: true,
      maxUserId: true,
      passwordHash: true,
      workerProfile: { select: { inn: true } },
    },
  });

  // Проверяем, не меняется ли ИНН: при очистке или смене без нового Jump-ответа сбрасываем устаревший статус
  const prevInn = currentWorker?.workerProfile?.inn ?? null;
  const innChanged = (inn ?? null) !== prevInn;
  let freshJumpSync = false;

  if (inn && validateRussianInn(inn)) {
    const agencyOrg = await prisma.org.findUnique({
      where: { id: agencyId },
      select: { verified: true },
    });
    if (agencyOrg?.verified) {
      const jumpRes = await syncContractorToJump({
        fullName: name,
        phone,
        inn,
        birthDate,
        passportSeries,
        passportNumber,
        homeAddress,
      });
      if (jumpRes.npdStatus !== "UNKNOWN") {
        npdStatus = jumpRes.npdStatus;
        freshJumpSync = true;
      }
      if (jumpRes.contractorId) {
        jumpContractorId = jumpRes.contractorId;
        freshJumpSync = true;
      }
    }
  }

  let emailUpdate: { email: string; emailVerifiedAt: null } | Record<string, never> = {};
  // H-2: разрешаем задать email только агентской заглушке без привязанных TG/MAX и пароля,
  // чтобы менеджер агентства не мог подменить email живого MiniApp-пользователя и угнать аккаунт.
  if (
    nextEmail &&
    currentWorker &&
    isAgencyPlaceholderEmail(currentWorker.email) &&
    !currentWorker.telegramId &&
    !currentWorker.maxUserId &&
    !currentWorker.passwordHash
  ) {
    if (!isAdmin(nextEmail) && !isSyntheticEmail(nextEmail) && !nextEmail.endsWith(".local")) {
      const taken = await prisma.user.findUnique({
        where: { email: nextEmail },
        select: { id: true },
      });
      if (!taken) {
        emailUpdate = { email: nextEmail, emailVerifiedAt: null };
      }
    }
  }

  const editTaxStatus = parseAgencyWorkerTaxStatus(formData.get("taxStatus"));
  const positionsSubmitted = formData.get("positionsSubmitted") === "1";
  const editPositionIds = Array.from(
    new Set(
      formData
        .getAll("positionIds")
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );
  const singlePositionId = Number(formData.get("positionId") ?? 0);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: workerId },
      data: {
        name,
        phone,
        ...emailUpdate,
      },
    });

    await tx.workerProfile.upsert({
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
        taxStatus: editTaxStatus,
        ...(innChanged && !freshJumpSync
          ? { npdStatus: null, jumpContractorId: null }
          : {
              ...(npdStatus ? { npdStatus } : {}),
              ...(jumpContractorId ? { jumpContractorId } : {}),
            }),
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
        taxStatus: editTaxStatus,
        hasMedBook,
        npdStatus: npdStatus ?? null,
        jumpContractorId: jumpContractorId ?? null,
        isLookingForWork: true,
      },
    });

    if (positionsSubmitted) {
      await tx.workerSkill.deleteMany({ where: { workerId } });
      if (editPositionIds.length > 0) {
        await tx.workerSkill.createMany({
          data: editPositionIds.map((pid) => ({ workerId, positionId: pid })),
        });
      }
    } else if (Number.isInteger(singlePositionId) && singlePositionId > 0) {
      await tx.workerSkill.upsert({
        where: { workerId_positionId: { workerId, positionId: singlePositionId } },
        update: {},
        create: { workerId, positionId: singlePositionId },
      });
    }
  });

  await reindexWorker(workerId, city, metro).catch((err) =>
    logNonCriticalError("agency.updateWorker.reindex", err),
  );

  // UX-1: если по кандидату СБ ранее вернула замечание REVISION, автоматически возвращаем его в очередь СБ (PENDING)
  await resubmitRevisionClearances(workerId, agencyId).catch((err) =>
    logNonCriticalError("agency.updateWorker.resubmitRevision", err),
  );

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  revalidatePath("/hr/security");
  redirect("/agency/workers?ok=updated");
}

/**
 * Удаляет сотрудника из базы агентства (отзывает представление).
 */
export async function removeAgencyWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  // UX-7: если агентство отменяет собственный неподтверждённый запрос (PENDING),
  // удаляем PENDING-связь без выставления REVOKED, чтобы не срабатывал 7-дневный бан
  const rep = await prisma.representation.findUnique({
    where: { workerId_agencyId: { workerId, agencyId } },
    select: { status: true },
  });
  if (rep?.status === "PENDING") {
    await prisma.$transaction(async (tx) => {
      await tx.representation.deleteMany({
        where: { workerId, agencyId, status: "PENDING" },
      });
      const w = await tx.user.findUnique({
        where: { id: workerId },
        select: { email: true },
      });
      if (w) {
        await tx.agencyInvite.updateMany({
          where: { agencyId, email: w.email, status: "PENDING" },
          data: { status: "CANCELLED" },
        });
      }
    });
  } else {
    await revokeRepresentation(workerId, agencyId);
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=removed");
}

/**
 * Отправляет самостоятельно зарегистрированному исполнителю запрос на вступление в базу агентства
 * (152-ФЗ: доступ к контактам и документам открывается только после подтверждения работника в /profile).
 */
export async function adoptSelfRegisteredWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

  const rl = checkRateLimit({
    key: `agency-adopt:${agencyId}`,
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!rl.allowed) redirect("/agency/workers?tab=invited");

  const workerId = String(formData.get("workerId") ?? "").trim();
  if (!workerId) redirect("/agency/workers");

  const [worker, agencyOrg, existingRep] = await Promise.all([
    prisma.user.findFirst({
      where: {
        id: workerId,
        role: "WORKER",
        // SEC-4: приглашать можно только публичных соискателей с согласием ПДн (не скрытых и не чужие заглушки)
        consentedAt: { not: null },
        NOT: { email: { endsWith: "@agency.horecago.local" } },
        workerProfile: { isLookingForWork: true },
      },
      select: { id: true },
    }),
    prisma.org.findUnique({ where: { id: agencyId }, select: { name: true, verified: true } }),
    prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId, agencyId } },
      select: { status: true, revokedAt: true },
    }),
  ]);
  if (!worker || !agencyOrg?.verified) redirect("/agency/workers");

  if (existingRep?.status !== "ACTIVE") {
    // 7-дневный cooldown после отзыва согласия работником (152-ФЗ, M-14)
    if (
      existingRep?.status === "REVOKED" &&
      existingRep.revokedAt &&
      Date.now() - existingRep.revokedAt.getTime() < 7 * 86_400_000
    ) {
      redirect("/agency/workers?error=cooldown&tab=invited");
    }
    await prisma.representation.upsert({
      where: { workerId_agencyId: { workerId: worker.id, agencyId } },
      update: { status: "PENDING" },
      create: {
        workerId: worker.id,
        agencyId,
        status: "PENDING",
      },
    });

    await notify(worker.id, {
      kind: "AGENCY_INVITE",
      title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
      body: "Агентство хочет добавить вас в свою базу и предлагать смены. Подтвердите или отклоните запрос в разделе «Профиль».",
      url: "/profile",
      buttonText: "Открыть профиль",
    }).catch((err) => logNonCriticalError("agency.adoptWorker.notify", err));
  }

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=invited_worker&tab=invited");
}

/**
 * Повторно отправляет сотруднику уведомление и письмо с просьбой подтвердить
 * добавление в базу HR-агентства (152-ФЗ).
 */
export async function remindPendingWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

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
    const rl = checkRateLimit({
      key: `agency-remind:${agencyId}:${workerId}`,
      windowMs: 24 * 60 * 60_000,
      max: 1,
    });
    if (rl.allowed) {
      await notify(workerId, {
        kind: "AGENCY_INVITE",
        title: `Напоминание от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
        body: "Агентство ждёт вашего подтверждения на добавление в свою базу персонала. Откройте раздел «Профиль» и подтвердите или отклоните запрос.",
        url: "/profile",
        buttonText: "Открыть профиль",
      }).catch((err) => logNonCriticalError("agency.remindPending.notify", err));
    }
  }

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=reminded&tab=invited");
}

/**
 * Удаляет отправленное email-приглашение сотрудника из списка приглашений агентства
 * и одновременно отменяет связанный неподтверждённый запрос `Representation(PENDING)`.
 */
export async function deleteAgencyInvite(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

  const inviteId = String(formData.get("inviteId") ?? "").trim();
  if (!inviteId) redirect("/agency/workers?tab=invited");

  await prisma.$transaction(async (tx) => {
    const invite = await tx.agencyInvite.findFirst({
      where: { id: inviteId, agencyId },
      select: { id: true, email: true },
    });
    if (!invite) return;

    await tx.agencyInvite.delete({ where: { id: invite.id } });
    const worker = await tx.user.findUnique({
      where: { email: invite.email },
      select: { id: true },
    });
    if (worker) {
      await tx.representation.deleteMany({
        where: { workerId: worker.id, agencyId, status: "PENDING" },
      });
    }
  });

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=removed&tab=invited");
}

/**
 * Удаляет скан документа (паспорт/медкнижка/прочее) у активного сотрудника агентства.
 */
export async function deleteAgencyWorkerDocument(formData: FormData) {
  const { agencyId } = await requireAgencyContext();
  const docId = String(formData.get("docId") ?? "").trim();
  if (!docId) redirect("/agency/workers");

  const doc = await prisma.document.findUnique({
    where: { id: docId },
    select: { id: true, workerId: true, url: true, uploadedById: true },
  });
  if (!doc) redirect("/agency/workers");

  const activeRep = await prisma.representation.findFirst({
    where: { workerId: doc.workerId, agencyId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!activeRep) redirect("/agency/workers?error=validation");

  // H-1: агентство может удалять только сканы, загруженные сотрудниками ЭТОГО агентства
  // (не личные документы работника и не сканы конкурирующего агентства).
  if (!doc.uploadedById) redirect("/agency/workers?error=validation");
  const uploaderMember = await prisma.membership.findUnique({
    where: { userId_orgId: { userId: doc.uploadedById, orgId: agencyId } },
    select: { userId: true },
  });
  if (!uploaderMember) redirect("/agency/workers?error=validation");

  // Сначала удаляем запись из БД, затем чистим файл с диска
  await prisma.document.delete({ where: { id: doc.id } });
  const uploadDir = getUploadsDir();
  await unlink(path.join(uploadDir, path.basename(doc.url))).catch(() => {});

  revalidatePath("/agency/workers");
  revalidatePath("/hr/security");
  redirect("/agency/workers?ok=updated");
}
