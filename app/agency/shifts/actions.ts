"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { checkWorkerEligibility, isUrgentShift, plannedHoursOf } from "@/lib/domain/vms";
import { normalizeDigits } from "@/lib/domain/verification";
import { buildHourlyRange } from "@/lib/domain/shift-time";
import { cityKeyOf } from "@/lib/domain/city";

function normalizePhone(raw: string): string {
  return raw.replace(/[^\d+]/g, "").slice(0, 20);
}

/**
 * Подача кандидата от HR-агентства на смену отеля:
 * - работает как с существующим работником пула агентства, так и через быстрый
 *   ввод (ФИО + телефон) без обязательной регистрации грузчика/мойщика по email;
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
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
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

  if (!workerId) {
    if (!quickName || !quickPhone) {
      redirect("/agency/shifts?error=missing_worker");
    }
    // Ищем работника по телефону — так мы гарантируем, что одного и того же
    // человека из Чёрного списка нельзя провести под новым дублем аккаунта.
    let worker = await prisma.user.findFirst({
      where: { phone: quickPhone, role: "WORKER" },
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

    // Привязываем к пулу агентства и добавляем навык по позиции смены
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
    await prisma.workerSkill.upsert({
      where: { workerId_positionId: { workerId: worker.id, positionId: shift.positionId } },
      update: {},
      create: { workerId: worker.id, positionId: shift.positionId },
    });

    workerId = worker.id;
  }

  // Если агентство передало ИНН/паспорт/медкнижку — сразу сохраняем в профиль для СБ и Jump
  if (inn || passportSeries || passportNumber || medBookNumber) {
    await prisma.workerProfile.upsert({
      where: { userId: workerId },
      update: {
        ...(inn ? { inn } : {}),
        ...(passportSeries ? { passportSeries } : {}),
        ...(passportNumber ? { passportNumber } : {}),
        ...(medBookNumber ? { medBookNumber, hasMedBook: true } : {}),
      },
      create: {
        userId: workerId,
        inn,
        passportSeries,
        passportNumber,
        medBookNumber,
        hasMedBook: Boolean(medBookNumber),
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
  revalidatePath(`/hr/shifts/${shift.id}`);
  revalidatePath("/hr/security");
  redirect("/agency/shifts?ok=submitted");
}

/**
 * Создание новой смены со стороны HR-агентства (например, по договорённости с
 * отелем или для закрытия регулярного графика клиентов агентства).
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
      address: link.clientOrg.address || "По адресу отеля",
      city: link.clientOrg.city || "Москва",
      cityKey: cityKeyOf(link.clientOrg.city || "Москва"),
    },
  });

  revalidatePath("/agency/shifts");
  revalidatePath("/hr");
  redirect("/agency/shifts?ok=shift_created");
}

/**
 * Быстрое добавление сотрудника в базу HR-агентства (ФИО + телефон + позиция + документы).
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
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
  const hasMedBook = Boolean(formData.get("hasMedBook")) || Boolean(medBookNumber);

  if (name.length < 2 || phone.length < 7) {
    redirect("/agency/workers?error=missing_fields");
  }

  let worker = await prisma.user.findFirst({
    where: { phone, role: "WORKER" },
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
      ...(inn ? { inn } : {}),
      ...(passportSeries ? { passportSeries } : {}),
      ...(passportNumber ? { passportNumber } : {}),
      ...(medBookNumber ? { medBookNumber } : {}),
    },
    create: {
      userId: worker.id,
      city,
      cityKey: cityKeyOf(city),
      isLookingForWork: true,
      hasMedBook,
      inn,
      passportSeries,
      passportNumber,
      medBookNumber,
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
