"use server";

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
import { notify } from "@/lib/domain/notify";
import { parseCoord } from "@/lib/format";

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
    jumpContractorId: String(formData.get("jumpContractorId") ?? ""),
    npdStatus: String(formData.get("npdStatus") ?? ""),
  });
}

/**
 * Быстрое добавление сотрудника в базу HR-агентства с автоподтягиванием Jump/ФНС
 * и сохранением адреса места жительства + координат для гео-подбора.
 */
export async function addAgencyWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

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
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));

  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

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
    }).catch((err) => logNonCriticalError("agency.addWorker.notifyConsent", err));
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

  revalidatePath("/agency/workers");
  revalidatePath("/agency/shifts");
  redirect("/agency/workers?ok=updated");
}

/**
 * Удаляет сотрудника из базы агентства (отзывает представление).
 */
export async function removeAgencyWorker(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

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
  const { agencyId } = await requireAgencyContext();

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
    await notify(workerId, {
      kind: "AGENCY_INVITE",
      title: `Напоминание от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
      body: "Агентство ждёт вашего подтверждения на добавление в свою базу персонала. Откройте раздел «Профиль» и подтвердите или отклоните запрос.",
      url: "/profile",
      buttonText: "Открыть профиль",
    }).catch((err) => logNonCriticalError("agency.remindPending.notify", err));
  }

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=reminded&tab=invited");
}

/**
 * Удаляет отправленное email-приглашение сотрудника из списка приглашений агентства.
 */
export async function deleteAgencyInvite(formData: FormData) {
  const { agencyId } = await requireAgencyContext();

  const inviteId = String(formData.get("inviteId") ?? "").trim();
  if (!inviteId) redirect("/agency/workers?tab=invited");

  await prisma.agencyInvite.deleteMany({
    where: { id: inviteId, agencyId },
  });

  revalidatePath("/agency/workers");
  redirect("/agency/workers?ok=removed&tab=invited");
}
