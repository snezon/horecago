"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireAgencyContext, logNonCriticalError } from "@/lib/guards";
import { boundedIntSchema } from "@/lib/validation/primitives";
import { checkWorkerEligibility, isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";
import { autoHireOnApplication } from "@/lib/domain/auto-hire";
import { ensurePendingClearance } from "@/lib/domain/clearances";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";
import { syncContractorToJump } from "@/lib/domain/jump-finance";
import { geocodeAddress } from "@/lib/domain/geo";
import { buildHourlyRange } from "@/lib/domain/shift-time";
import { cityKeyOf } from "@/lib/domain/city";
import { notify } from "@/lib/domain/notify";
import { notifyNewApplication } from "@/lib/domain/application-notice";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";
import { notifyCandidatesAboutNewShift } from "@/lib/domain/new-shift-alerts";
import { isAgencyPlaceholderEmail, normalizePhone, parseCoord } from "@/lib/format";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { grossRateFromProviderNet, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import { assessAgencyPayoutRequisites } from "@/lib/domain/agency-requisites";
import { findOverlappingHiredShift } from "@/lib/domain/availability";

const rateSchema = boundedIntSchema(100, 50_000, 550);
const headcountSchema = boundedIntSchema(1, 50, 1);
const MAX_BATCH_CANDIDATES = 15;

async function submitExistingWorkerToShift(params: {
  agencyId: string;
  agencyName: string;
  shift: {
    id: string;
    orgId: string | null;
    positionId: number;
    title: string;
    shiftStart: Date;
    shiftEnd: Date;
  };
  workerId: string;
  quotedHourlyRate: number;
  note: string | null;
}): Promise<
  | { outcome: "submitted" }
  | { outcome: "invited" }
  | { outcome: "error"; code: "missing_worker" | "cooldown" | "blocked" | "busy" | "already_hired" | "already_applied" }
> {
  const { agencyId, agencyName, shift, workerId, quotedHourlyRate, note } = params;

  const existingUser = await prisma.user.findFirst({
    where: { id: workerId, role: "WORKER" },
    include: {
      representations: { where: { agencyId, status: "ACTIVE" }, select: { agencyId: true } },
    },
  });
  if (!existingUser) {
    return { outcome: "error", code: "missing_worker" };
  }

  if (existingUser.representations.length === 0) {
    const priorRep = await prisma.representation.findUnique({
      where: { workerId_agencyId: { workerId: existingUser.id, agencyId } },
      select: { status: true, revokedAt: true },
    });
    if (
      priorRep?.status === "REVOKED" &&
      priorRep.revokedAt &&
      Date.now() - priorRep.revokedAt.getTime() < 7 * 86_400_000
    ) {
      return { outcome: "error", code: "cooldown" };
    }
    await prisma.representation.upsert({
      where: { workerId_agencyId: { workerId: existingUser.id, agencyId } },
      update: { status: "PENDING" },
      create: { workerId: existingUser.id, agencyId, status: "PENDING" },
    });
    await notify(existingUser.id, {
      kind: "AGENCY_INVITE",
      title: `Запрос от HR-агентства «${agencyName}»`,
      body: `Агентство хочет предложить вам смену «${shift.title}». Подтвердите сотрудничество в разделе «Профиль».`,
      url: "/profile",
      buttonText: "Открыть профиль",
    }).catch((err) => logNonCriticalError("agency.submitCandidate.notifyInvite", err));
    return { outcome: "invited" };
  }

  // Занятого на пересекающейся смене (HIRED) сотрудника нельзя предложить на эти даты
  const overlap = await findOverlappingHiredShift(
    workerId,
    shift.shiftStart,
    shift.shiftEnd,
    shift.id,
  );
  if (overlap) {
    return { outcome: "error", code: "busy" };
  }

  if (shift.orgId) {
    const eligibility = await checkWorkerEligibility(shift.orgId, workerId);
    if (!eligibility.allowed) {
      return { outcome: "error", code: "blocked" };
    }
  }

  await prisma.workerSkill.upsert({
    where: { workerId_positionId: { workerId, positionId: shift.positionId } },
    update: {},
    create: { workerId, positionId: shift.positionId },
  });

  // Атомарная подача без TOCTOU-сброса параллельного HIRED обратно в PENDING (C-2)
  const submitTx = await prisma.$transaction(
    async (tx): Promise<
      | { ok: true; appId: string }
      | { ok: false; error: "already_hired" | "already_applied" }
    > => {
      const existing = await tx.application.findUnique({
        where: { shiftId_workerId: { shiftId: shift.id, workerId } },
        select: { id: true, status: true, agencyId: true },
      });
      if (existing) {
        if (existing.status === "HIRED") return { ok: false, error: "already_hired" };
        // FIN-1: запрещаем перезапись quotedHourlyRate in-place у уже поданной PENDING-заявки
        if (existing.status === "PENDING") {
          return { ok: false, error: "already_applied" };
        }
        const updated = await tx.application.updateMany({
          where: { id: existing.id, status: "REJECTED" },
          data: {
            agencyId,
            quotedHourlyRate,
            message: note,
            initiator: "AGENCY",
            status: "PENDING",
            payoutChannel: "AGENCY",
          },
        });
        if (updated.count === 0) return { ok: false, error: "already_hired" };
        return { ok: true, appId: existing.id };
      }

      try {
        const created = await tx.application.create({
          data: {
            shiftId: shift.id,
            workerId,
            agencyId,
            quotedHourlyRate,
            message: note,
            initiator: "AGENCY",
            status: "PENDING",
            payoutChannel: "AGENCY",
          },
          select: { id: true },
        });
        return { ok: true, appId: created.id };
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === "P2002") return { ok: false, error: "already_applied" };
        throw err;
      }
    },
  );

  if (!submitTx.ok) {
    return { outcome: "error", code: submitTx.error };
  }

  if (shift.orgId) {
    await ensurePendingClearance(shift.orgId, workerId);
  }

  // Если на смене включён авто-найм и окно сбора уже прошло — запускаем добор (H-6)
  await autoHireOnApplication(submitTx.appId).catch(() => false);

  await notifyNewApplication(submitTx.appId).catch((err) =>
    logNonCriticalError("agency.submitCandidate.notifyNewApp", err),
  );
  if (shift.orgId) {
    await notifySecurityPending({
      orgId: shift.orgId,
      workerId,
      shiftTitle: shift.title,
    }).catch((err) => logNonCriticalError("agency.submitCandidate.notifySecurity", err));
  }

  return { outcome: "submitted" };
}

/**
 * Подача кандидата от HR-агентства на смену отеля:
 * - работает с существующим работником пула агентства, с самостоятельно
 *   зарегистрированным работником рядом (отправляя запрос 152-ФЗ), а также через
 *   быстрый ввод с автоподтягиванием Jump/ФНС и адресом проживания;
 * - проверяет допуск СБ и Чёрный список отеля (если забанен — блокирует подачу);
 * - фиксирует предложенную ставку `quotedHourlyRate` для сравнения у HR отеля.
 */
export async function submitAgencyCandidate(formData: FormData) {
  const { user, agencyId } = await requireAgencyContext();

  // Жёсткий гейт: без заполненных реквизитов для автоматических выплат по API Т-Банка
  // HR-агентство не может предлагать сотрудников на смены отелей.
  const agencyOrg = await prisma.org.findUnique({
    where: { id: agencyId },
    select: {
      name: true,
      verified: true,
      legalName: true,
      inn: true,
      kpp: true,
      bankAccount: true,
      bankBik: true,
      bankName: true,
      bankCorrAccount: true,
      vatRate: true,
    },
  });
  if (!assessAgencyPayoutRequisites(agencyOrg).ready) {
    redirect("/agency/shifts?error=missing_requisites");
  }

  const shiftId = String(formData.get("shiftId") ?? "");
  const batchWorkerIds = Array.from(
    new Set(
      formData
        .getAll("workerIds")
        .map((v) => String(v ?? "").trim())
        .filter(Boolean),
    ),
  ).slice(0, MAX_BATCH_CANDIDATES);
  const singleWorkerId = String(formData.get("workerId") ?? "").trim();
  const targetWorkerIds =
    batchWorkerIds.length > 0 ? batchWorkerIds : singleWorkerId ? [singleWorkerId] : [];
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
  // FIN-5: npdStatus и jumpContractorId заполняются только серверной синхронизацией с Jump.Finance, не из FormData
  let npdStatus: string | null = null;
  // Агентство видит и вводит нетто-ставку (за вычетом 10% комиссии Horeca.tech);
  // в базе храним ставку отеля (gross), чтобы расчёты отеля и выплата агентству совпадали без потерь.
  const providerNetRate = rateSchema.parse(formData.get("quotedHourlyRate"));
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;

  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (
    !shift ||
    shift.status !== "OPEN" ||
    shift.shiftEnd.getTime() <= Date.now() ||
    shift.hiredCount >= shift.headcount
  ) {
    redirect("/agency/shifts?error=shift_closed");
  }
  const quotedHourlyRate = grossRateFromProviderNet(
    providerNetRate,
    shift.hourlyRate,
    PLATFORM_COMMISSION_PCT,
  );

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

  // Массовая или одиночная подача выбранных сотрудников из базы / самозарегистрированных
  if (targetWorkerIds.length > 0) {
    let submittedCount = 0;
    let invitedCount = 0;
    let skippedCount = 0;
    let firstError: "missing_worker" | "cooldown" | "blocked" | "busy" | "already_hired" | "already_applied" | null = null;

    for (const candidateId of targetWorkerIds) {
      const res = await submitExistingWorkerToShift({
        agencyId,
        agencyName: agencyOrg?.name || "Агентство",
        shift: {
          id: shift.id,
          orgId: shift.orgId,
          positionId: shift.positionId,
          title: shift.title,
          shiftStart: shift.shiftStart,
          shiftEnd: shift.shiftEnd,
        },
        workerId: candidateId,
        quotedHourlyRate,
        note,
      });
      if (res.outcome === "submitted") {
        submittedCount += 1;
      } else if (res.outcome === "invited") {
        invitedCount += 1;
      } else {
        skippedCount += 1;
        if (!firstError) firstError = res.code;
      }
    }

    revalidatePath("/agency/shifts");
    revalidatePath("/agency/workers");
    revalidatePath(`/hr/shifts/${shift.id}`);
    revalidatePath("/hr/security");

    if (submittedCount > 0) {
      redirect(
        `/agency/shifts?ok=submitted&count=${submittedCount}${skippedCount > 0 ? `&skipped=${skippedCount}` : ""}`,
      );
    }
    if (invitedCount > 0) {
      redirect(`/agency/shifts?ok=worker_invited&count=${invitedCount}`);
    }
    if (firstError === "blocked") {
      const msg = encodeURIComponent("Кандидат не допущен на этот объект");
      redirect(`/agency/shifts?error=blocked&msg=${msg}`);
    }
    redirect(`/agency/shifts?error=${firstError ?? "missing_worker"}`);
  }

  let workerId = "";
  let resolvedName = quickName;
  let resolvedPhone = quickPhone;
  let isNewQuickWorker = false;

  if (!workerId) {
    if (quickName.length < 2 || quickPhone.length < 7) {
      redirect("/agency/shifts?error=missing_worker");
    }
    let existingWorker = await prisma.user.findFirst({
      where: {
        role: "WORKER",
        OR: [
          ...(inn ? [{ workerProfile: { inn } }] : []),
          { phone: quickPhone },
        ],
      },
      include: {
        representations: { select: { agencyId: true, status: true, revokedAt: true } },
      },
    });

    if (existingWorker) {
      const isAlreadyOurs = existingWorker.representations.some(
        (r) => r.agencyId === agencyId && r.status === "ACTIVE",
      );
      const belongsToOtherAgency = existingWorker.representations.some(
        (r) => r.agencyId !== agencyId && r.status === "ACTIVE",
      );
      const prevRepThisAgency = existingWorker.representations.find((r) => r.agencyId === agencyId);
      if (!isAlreadyOurs) {
        if (isAgencyPlaceholderEmail(existingWorker.email)) {
          if (belongsToOtherAgency) {
            redirect("/agency/shifts?error=missing_worker");
          }
          // Осиротевшая заглушка другого агентства без активных связей — создаём новую запись
          existingWorker = null;
        }
      }
      if (existingWorker && !isAlreadyOurs) {
        // SEC-4: аккаунт без подтверждённой почты/верификации организации не может рассылать запросы существующим пользователям
        if (!(await canAccessSensitiveWorkerPii(user.id, agencyId))) {
          redirect("/agency/shifts?error=missing_worker");
        }
        const sevenDaysMs = 7 * 86_400_000;
        if (
          prevRepThisAgency?.status === "REVOKED" &&
          prevRepThisAgency.revokedAt &&
          Date.now() - prevRepThisAgency.revokedAt.getTime() < sevenDaysMs
        ) {
          // UX-7: отдельный код cooldown вместо вводящего в заблуждение blocked («СБ не допустила»)
          redirect("/agency/shifts?error=cooldown");
        }
        await prisma.representation.upsert({
          where: { workerId_agencyId: { workerId: existingWorker.id, agencyId } },
          update: { status: "PENDING" },
          create: { workerId: existingWorker.id, agencyId, status: "PENDING" },
        });
        await notify(existingWorker.id, {
          kind: "AGENCY_INVITE",
          title: `Запрос от HR-агентства «${agencyOrg?.name || "Агентство"}»`,
          body: "Агентство хочет добавить вас в свою базу и подавать на смены. Подтвердите или отклоните запрос в разделе «Профиль».",
          url: "/profile",
          buttonText: "Открыть профиль",
        }).catch((err) => logNonCriticalError("agency.submitCandidate.notifyConsent", err));
        revalidatePath("/agency/workers");
        redirect("/agency/shifts?ok=worker_invited");
      }
    }

    if (existingWorker) {
      const quickOverlap = await findOverlappingHiredShift(
        existingWorker.id,
        shift.shiftStart,
        shift.shiftEnd,
        shift.id,
      );
      if (quickOverlap) {
        redirect("/agency/shifts?error=busy");
      }
      workerId = existingWorker.id;
      resolvedName = existingWorker.name || quickName;
      resolvedPhone = existingWorker.phone || quickPhone;
    } else {
      isNewQuickWorker = true;
      // Случайный синтетический email + строго create() — невозможно перехватить чужого сотрудника.
      // isLookingForWork: false — не публикуем оффлайн-заглушку без согласия в публичный каталог /workers (M-2).
      const syntheticEmail = `w.${randomBytes(8).toString("hex")}@agency.horecago.local`;
      const created = await prisma.user.create({
        data: {
          email: syntheticEmail,
          name: quickName,
          phone: quickPhone,
          role: "WORKER",
          emailVerifiedAt: null,
          workerProfile: {
            create: {
              city: shift.city || "Москва",
              cityKey: cityKeyOf(shift.city || "Москва"),
              isLookingForWork: false,
              hasMedBook: Boolean(medBookNumber),
            },
          },
        },
      });
      workerId = created.id;
      resolvedName = created.name || quickName;
      resolvedPhone = created.phone || quickPhone;
    }
  }

  if (shift.orgId) {
    const eligibility = await checkWorkerEligibility(shift.orgId, workerId);
    if (!eligibility.allowed) {
      // Не передаём конфиденциальную причину СБ (sbReason) в query-параметрах URL
      const msg = encodeURIComponent("Кандидат не допущен на этот объект");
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
  // C-4: если кандидат был отклонён HR (REJECTED), но прошёл checkWorkerEligibility (СБ/ЧС не блокирует),
  // разрешаем повторную подачу — upsert ниже переведёт заявку обратно в PENDING.
  if (existingApp && existingApp.status === "PENDING" && existingApp.agencyId !== agencyId) {
    redirect("/agency/shifts?error=already_applied");
  }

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

  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, shift.city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }

  let syncedJumpId: string | null = null;
  if (inn && validateRussianInn(inn)) {
    // Синхронизируем с общим Jump.Finance только для верифицированных агентств (H-1)
    const agencyOrg = await prisma.org.findUnique({
      where: { id: agencyId },
      select: { verified: true },
    });
    if (agencyOrg?.verified) {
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
  }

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

  // Атомарная подача без TOCTOU-сброса параллельного HIRED обратно в PENDING (C-2)
  const submitTx = await prisma.$transaction(
    async (tx): Promise<
      | { ok: true; appId: string }
      | { ok: false; error: "already_hired" | "already_applied" }
    > => {
      const existing = await tx.application.findUnique({
        where: { shiftId_workerId: { shiftId: shift.id, workerId } },
        select: { id: true, status: true, agencyId: true },
      });
      if (existing) {
        if (existing.status === "HIRED") return { ok: false, error: "already_hired" };
        // FIN-1: запрещаем перезапись quotedHourlyRate in-place у уже поданной PENDING-заявки (защита от подмены ставки)
        if (existing.status === "PENDING") {
          return { ok: false, error: "already_applied" };
        }
        const updated = await tx.application.updateMany({
          where: {
            id: existing.id,
            status: "REJECTED",
          },
          data: {
            agencyId,
            quotedHourlyRate,
            message: note,
            initiator: "AGENCY",
            status: "PENDING",
            payoutChannel: "AGENCY",
          },
        });
        if (updated.count === 0) return { ok: false, error: "already_hired" };
        return { ok: true, appId: existing.id };
      }

      try {
        const created = await tx.application.create({
          data: {
            shiftId: shift.id,
            workerId,
            agencyId,
            quotedHourlyRate,
            message: note,
            initiator: "AGENCY",
            status: "PENDING",
            payoutChannel: "AGENCY",
          },
          select: { id: true },
        });
        return { ok: true, appId: created.id };
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === "P2002") return { ok: false, error: "already_applied" };
        throw err;
      }
    },
  );

  if (!submitTx.ok) {
    redirect(`/agency/shifts?error=${submitTx.error}`);
  }
  const submittedApp = { id: submitTx.appId };

  if (shift.orgId) {
    await ensurePendingClearance(shift.orgId, workerId);
  }

  // Если на смене включён авто-найм и окно сбора уже прошло — запускаем добор (H-6)
  await autoHireOnApplication(submittedApp.id).catch(() => false);

  // M-2: уведомляем HR отеля и при обычном отклике, и при авто-найме (notifyNewApplication учитывает status === "HIRED")
  await notifyNewApplication(submittedApp.id).catch((err) =>
    logNonCriticalError("agency.submitCandidate.notifyNewApp", err),
  );
  if (shift.orgId) {
    await notifySecurityPending({
      orgId: shift.orgId,
      workerId,
      shiftTitle: shift.title,
    }).catch((err) => logNonCriticalError("agency.submitCandidate.notifySecurity", err));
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
  const { user, agencyId } = await requireAgencyContext();

  const clientOrgId = String(formData.get("clientOrgId") ?? "").trim();
  const rawDepartmentId = String(formData.get("departmentId") ?? "").trim() || null;
  const positionId = Number(formData.get("positionId"));
  const title = String(formData.get("title") ?? "").trim().slice(0, 120);
  const description =
    String(formData.get("description") ?? "").trim().slice(0, 2000) || "Смена создана HR-агентством";
  const dateStr = String(formData.get("date") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "09:00").trim();
  const endTime = String(formData.get("endTime") ?? "20:00").trim();
  const headcount = headcountSchema.parse(formData.get("headcount"));
  const hourlyRate = rateSchema.parse(formData.get("hourlyRate"));

  if (!clientOrgId || !Number.isInteger(positionId) || positionId <= 0 || !title || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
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

  let departmentId: string | null = null;
  if (rawDepartmentId) {
    const ownedDept = await prisma.department.findFirst({
      where: { id: rawDepartmentId, orgId: clientOrgId },
      select: { id: true },
    });
    departmentId = ownedDept?.id ?? null;
  }

  const { shiftStart, shiftEnd } = buildHourlyRange(dateStr, startTime, endTime);
  if (Number.isNaN(shiftStart.getTime()) || Number.isNaN(shiftEnd.getTime()) || shiftEnd <= shiftStart) {
    redirect("/agency/shifts?error=invalid_shift");
  }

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

  // Привязываем shift.hrId к владельцу/менеджеру отеля (а не к сотруднику агентства),
  // чтобы агентство не получало прав заказчика на подтверждение выходов и отзывы от имени отеля.
  const hotelOwnerMember = await prisma.membership.findFirst({
    where: { orgId: clientOrgId, role: { in: ["OWNER", "ADMIN", "MANAGER"] } },
    orderBy: { createdAt: "asc" },
    select: { userId: true },
  });
  const shiftHrId = hotelOwnerMember?.userId ?? user.id;

  const createdShift = await prisma.shift.create({
    data: {
      hrId: shiftHrId,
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

  void notifyCandidatesAboutNewShift(createdShift.id).catch((err) => {
    console.error("[new-shift-alerts] createAgencyShift failed", err);
  });

  revalidatePath("/agency/shifts");
  revalidatePath("/hr");
  redirect("/agency/shifts?ok=shift_created");
}
