import { prisma } from "@/lib/db";
import { PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance-shared";

export const URGENT_THRESHOLD_HOURS = 72;

/**
 * Определяет, является ли заявка экстрастаффом (<72 часов до начала смены).
 */
export function isUrgentShift(shiftStart: Date, createdAt: Date = new Date()): boolean {
  const diffHours = (shiftStart.getTime() - createdAt.getTime()) / 3_600_000;
  return diffHours < URGENT_THRESHOLD_HOURS;
}

/**
 * Плановая длительность смены в часах (для почасовой — разница между началом и концом,
 * для суточной — workHoursPerDay * дней).
 */
export function plannedHoursOf(shift: {
  kind: string;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
}): number {
  const rawHours = (shift.shiftEnd.getTime() - shift.shiftStart.getTime()) / 3_600_000;
  if (shift.kind === "DAILY") {
    const days = Math.max(1, Math.round(rawHours / 24));
    const perDay = shift.workHoursPerDay && shift.workHoursPerDay > 0 ? shift.workHoursPerDay : 12;
    return days * perDay;
  }
  return Math.max(1, Math.round(rawHours * 100) / 100);
}

/**
 * Итоговая часовая ставка для расчёта табеля и УПД:
 * 1) замороженная ставка на момент найма (`snapshotHourlyRate`),
 * 2) ставка, предложенная агентством в отклике (`quotedHourlyRate`),
 * 3) целевая часовая ставка смены (`shift.hourlyRate`),
 * 4) расчёт из `shift.payment / plannedHours`.
 */
export function effectiveHourlyRate(
  app: { quotedHourlyRate: number | null; snapshotHourlyRate?: number | null },
  shift: {
    hourlyRate: number | null;
    payment: number;
    kind: string;
    shiftStart: Date;
    shiftEnd: Date;
    workHoursPerDay: number | null;
  },
): number {
  if (app.snapshotHourlyRate && Number.isFinite(app.snapshotHourlyRate) && app.snapshotHourlyRate > 0) {
    return Math.round(app.snapshotHourlyRate);
  }
  if (app.quotedHourlyRate && Number.isFinite(app.quotedHourlyRate) && app.quotedHourlyRate > 0) {
    return Math.round(app.quotedHourlyRate);
  }
  if (shift.hourlyRate && Number.isFinite(shift.hourlyRate) && shift.hourlyRate > 0) {
    return Math.round(shift.hourlyRate);
  }
  const hours = plannedHoursOf(shift);
  if (!Number.isFinite(shift.payment) || shift.payment <= 0 || hours <= 0) return 0;
  return Math.max(0, Math.round(shift.payment / hours));
}

/**
 * Фактические оплачиваемые часы:
 * - если есть `actualMinutes` (чекин/чекаут или ручное подтверждение супервайзера) — берём их;
 * - если отмечено `outcome === "NO_SHOW"` — 0;
 * - если отмечено `outcome === "SHOWED"` без точных минут — плановые часы.
 */
export function billableHoursOf(
  app: { actualMinutes: number | null; outcome: string | null },
  shift: {
    kind: string;
    shiftStart: Date;
    shiftEnd: Date;
    workHoursPerDay: number | null;
  },
): number {
  if (app.outcome === "NO_SHOW") return 0;
  if (app.actualMinutes != null) {
    return Math.round((app.actualMinutes / 60) * 100) / 100;
  }
  if (app.outcome === "SHOWED") {
    return plannedHoursOf(shift);
  }
  return 0;
}

/**
 * Проверка допуска работника в отель перед подачей кандидатуры:
 * блокирует Чёрный список и финальный недопуск СБ (REJECTED) независимо от агентства.
 * Статус REVISION («Отклонён на доработку») повторную подачу РАЗРЕШАЕТ.
 */
export async function checkWorkerEligibility(
  clientOrgId: string,
  workerId: string,
): Promise<{
  allowed: boolean;
  reason?: string;
  clearance?: { sbStatus: string; sbReason?: string | null; listStatus: string };
}> {
  const clearance = await prisma.workerOrgClearance.findUnique({
    where: { orgId_workerId: { orgId: clientOrgId, workerId } },
  });

  if (!clearance) {
    return { allowed: true, clearance: { sbStatus: "PENDING", sbReason: null, listStatus: "NONE" } };
  }

  if (clearance.listStatus === "BLACKLIST") {
    return {
      allowed: false,
      reason: "Работник находится в чёрном списке отеля и заблокирован для всех агентств.",
      clearance,
    };
  }

  if (clearance.sbStatus === "REJECTED") {
    return {
      allowed: false,
      reason: clearance.sbReason
        ? `СБ отеля: не допущен (финальный блок). Причина: ${clearance.sbReason}`
        : "Служба безопасности отеля не допустила этого работника на объект (финальный блок).",
      clearance,
    };
  }

  return { allowed: true, clearance };
}

export interface TimesheetDetailRow {
  applicationId: string;
  shiftId: string;
  date: Date;
  departmentName: string;
  departmentCode: string | null;
  positionName: string;
  serviceName: string;
  gradeName: string | null;
  isUrgent: boolean;
  agencyId: string | null;
  agencyName: string;
  agencyInn: string | null;
  workerId: string;
  workerName: string;
  workerPhone: string | null;
  workerInn?: string | null;
  workerNpdStatus?: string | null;
  plannedHours: number;
  actualHours: number;
  lateMinutes: number;
  hourlyRate: number;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  totalWithVat: number;
  commissionPct: number;
  commissionAmount: number;
  supervisorRating: number | null;
  confirmed: boolean;
  outcome: string | null;
  payoutChannel: string;
  payoutStatus?: string;
}

export interface DirectWorkerTimesheetSummary {
  workerId: string;
  workerName: string;
  workerPhone: string | null;
  workerInn: string | null;
  workerNpdStatus: string | null;
  jumpContractorId: string | null;
  payoutMethod: string | null;
  payoutPhone: string | null;
  payoutBankName: string | null;
  payoutBankAccount: string | null;
  payoutBankBik: string | null;
  payoutRequisitesReady: boolean;
  payoutRequisitesSummary: string | null;
  shiftsCount: number;
  totalHours: number;
  totalAmount: number;
  platformCommission: number;
  hotelTotal: number;
  paidCount: number;
  unpaidCount: number;
  shifts: Array<{
    applicationId: string;
    shiftId: string;
    date: Date;
    departmentName: string;
    positionName: string;
    actualHours: number;
    hourlyRate: number;
    amount: number;
    platformCommission: number;
    hotelTotal: number;
    payoutStatus: string; // "PENDING" | "READY" | "PROCESSING" | "PAID"
    payoutError: string | null;
    jumpReceiptUrl: string | null;
  }>;
}

export interface AgencyTimesheetSummary {
  agencyId: string | null;
  agencyName: string;
  agencyLegalName: string | null;
  agencyInn: string | null;
  agencyKpp: string | null;
  agencyEdoId: string | null;
  agencyAddress: string | null;
  contractNumber: string | null;
  contractDate: string | null;
  vatRate: number;
  commissionPct: number;
  paymentDays: number;
  shiftsCount: number;
  totalHours: number;
  subtotal: number;
  vatAmount: number;
  totalWithVat: number;
  commissionAmount: number;
  groupedLines: Array<{
    departmentName: string;
    serviceName: string;
    hourlyRate: number;
    hours: number;
    subtotal: number;
    vatAmount: number;
    totalWithVat: number;
  }>;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Строит табель и финансовую сводку за период по отелю:
 * - детальные строки (для выгрузки в 1С),
 * - сгруппированные строки по агентствам и ЦФО (для генерации УПД Диадок и биллинга 3%).
 */
export async function buildHotelTimesheet(params: {
  orgId: string;
  from: Date;
  to: Date;
  agencyId?: string | null;
}): Promise<{
  details: TimesheetDetailRow[];
  byAgency: AgencyTimesheetSummary[];
  agencySummaries: AgencyTimesheetSummary[];
  directWorkers: DirectWorkerTimesheetSummary[];
  agencyTotals: {
    shiftsCount: number;
    totalHours: number;
    subtotal: number;
    vatAmount: number;
    totalWithVat: number;
    commissionAmount: number;
  };
  directTotals: {
    workersCount: number;
    shiftsCount: number;
    totalHours: number;
    totalAmount: number;
    platformCommission: number;
    hotelTotal: number;
    paidAmount: number;
    unpaidAmount: number;
    unpaidCommission: number;
    unpaidHotelTotal: number;
  };
  totals: {
    shiftsCount: number;
    totalHours: number;
    subtotal: number;
    vatAmount: number;
    totalWithVat: number;
    commissionAmount: number;
  };
}> {
  const links = await prisma.hotelAgencyLink.findMany({
    where: { clientOrgId: params.orgId },
    include: { agencyOrg: true },
  });
  const linkByAgencyId = new Map(links.map((l) => [l.agencyOrgId, l]));

  const applications = await prisma.application.findMany({
    where: {
      status: "HIRED",
      ...(params.agencyId ? { agencyId: params.agencyId } : {}),
      shift: {
        orgId: params.orgId,
        status: { not: "CANCELLED" },
        shiftStart: { gte: params.from, lte: params.to },
      },
    },
    include: {
      worker: {
        include: {
          workerProfile: {
            select: {
              inn: true,
              birthDate: true,
              passportSeries: true,
              passportNumber: true,
              npdStatus: true,
              jumpContractorId: true,
              payoutMethod: true,
              payoutPhone: true,
              payoutBankName: true,
              payoutBankAccount: true,
              payoutBankBik: true,
            },
          },
        },
      },
      agency: true,
      shift: {
        include: {
          position: true,
          department: true,
          grade: true,
        },
      },
    },
    orderBy: [{ shift: { shiftStart: "asc" } }, { createdAt: "asc" }],
  });

  const details: TimesheetDetailRow[] = [];
  const agencyBuckets = new Map<string, AgencyTimesheetSummary>();
  const directWorkerBuckets = new Map<string, DirectWorkerTimesheetSummary>();

  for (const app of applications) {
    const shift = app.shift;
    const plannedHours = plannedHoursOf(shift);
    const actualHours = billableHoursOf(app, shift);
    const hourlyRate = effectiveHourlyRate(app, shift);

    const link = app.agencyId ? linkByAgencyId.get(app.agencyId) : undefined;
    // Используем замороженный на момент найма финансовый снапшот (если есть),
    // иначе откатываемся к текущему договору или единой агентской ставке платформы 5%.
    const vatRate = app.snapshotVatRate ?? link?.vatRate ?? 0;
    const commissionPct = app.snapshotCommissionPct ?? link?.commissionPct ?? PLATFORM_COMMISSION_PCT;

    const subtotal = roundMoney(actualHours * hourlyRate);
    const vatAmount = roundMoney((subtotal * vatRate) / 100);
    const totalWithVat = roundMoney(subtotal + vatAmount);
    const commissionAmount = roundMoney((subtotal * commissionPct) / 100);

    const departmentName =
      app.snapshotDepartmentName ?? shift.department?.name ?? "Без подразделения";
    const serviceName =
      app.snapshotServiceName ??
      (shift.grade?.serviceName?.trim() || `Услуги персонала (${shift.position.name})`);

    const agencyKey =
      app.agencyId ?? (app.payoutChannel === "JUMP_DIRECT" ? "__JUMP_DIRECT__" : "__DIRECT__");
    const agencyName =
      app.agency?.name ??
      (app.payoutChannel === "JUMP_DIRECT" ? "Прямой пул (Jump Т-Банк)" : "Прямой найм");

    details.push({
      applicationId: app.id,
      shiftId: shift.id,
      date: shift.shiftStart,
      departmentName,
      departmentCode: shift.department?.code ?? null,
      positionName: shift.position.name,
      serviceName,
      gradeName: shift.grade?.name ?? null,
      isUrgent: shift.isUrgent,
      agencyId: app.agencyId,
      agencyName,
      agencyInn: app.agency?.inn ?? null,
      workerId: app.workerId,
      workerName: app.worker.name ?? app.worker.email,
      workerPhone: app.worker.phone,
      workerInn: app.worker.workerProfile?.inn ?? null,
      workerNpdStatus: app.worker.workerProfile?.npdStatus ?? null,
      plannedHours,
      actualHours,
      lateMinutes: app.lateMinutes,
      hourlyRate,
      subtotal,
      vatRate,
      vatAmount,
      totalWithVat,
      commissionPct,
      commissionAmount,
      supervisorRating: app.supervisorRating,
      confirmed: Boolean(app.supervisorConfirmedAt || app.outcome),
      outcome: app.outcome,
      payoutChannel: app.payoutChannel,
      payoutStatus: app.payoutStatus,
    });

    if (actualHours <= 0) continue;

    // Самостоятельные исполнители (не от HR-агентства) — агентская модель Horeca.tech:
    // отель оплачивает 100% ставки смены (`subtotal`), платформа удерживает комиссию (5%) при выплате,
    // исполнитель получает 95% (`workerNetAmount`) на карту / СБП через Jump.Finance (чек НПД на полную сумму смены).
    if (!app.agencyId) {
      const wp = app.worker.workerProfile;
      const directCommission = roundMoney((subtotal * commissionPct) / 100);
      const workerNetAmount = roundMoney(Math.max(0, subtotal - directCommission));
      const directHotelTotal = subtotal;
      let dw = directWorkerBuckets.get(app.workerId);
      if (!dw) {
        const hasInn = Boolean(wp?.inn && wp.inn.replace(/\D/g, "").length === 12);
        const hasPassport = Boolean(
          wp?.passportSeries &&
            wp.passportSeries.replace(/\D/g, "").length === 4 &&
            wp?.passportNumber &&
            wp.passportNumber.replace(/\D/g, "").length === 6,
        );
        const hasSbp =
          wp?.payoutMethod === "SBP" &&
          Boolean(wp.payoutPhone && wp.payoutPhone.replace(/\D/g, "").length >= 10) &&
          Boolean(wp.payoutBankName?.trim());
        const hasBankAcc =
          wp?.payoutMethod === "BANK_ACCOUNT" &&
          Boolean(wp.payoutBankAccount && wp.payoutBankAccount.replace(/\D/g, "").length === 20) &&
          Boolean(wp.payoutBankBik && wp.payoutBankBik.replace(/\D/g, "").length === 9);
        const reqSummary = hasSbp
          ? `СБП · ${wp!.payoutBankName!.trim()} (${wp!.payoutPhone!.trim()})`
          : hasBankAcc
            ? `Р/с •••• ${wp!.payoutBankAccount!.replace(/\D/g, "").slice(-4)} · БИК ${wp!.payoutBankBik!.replace(/\D/g, "")}`
            : null;
        dw = {
          workerId: app.workerId,
          workerName: app.worker.name ?? app.worker.email,
          workerPhone: app.worker.phone,
          workerInn: wp?.inn ?? null,
          workerNpdStatus: wp?.npdStatus ?? null,
          jumpContractorId: wp?.jumpContractorId ?? null,
          payoutMethod: wp?.payoutMethod ?? null,
          payoutPhone: wp?.payoutPhone ?? null,
          payoutBankName: wp?.payoutBankName ?? null,
          payoutBankAccount: wp?.payoutBankAccount ?? null,
          payoutBankBik: wp?.payoutBankBik ?? null,
          payoutRequisitesReady: Boolean(
            app.worker.name && hasInn && wp?.birthDate && hasPassport && (hasSbp || hasBankAcc),
          ),
          payoutRequisitesSummary: reqSummary,
          shiftsCount: 0,
          totalHours: 0,
          totalAmount: 0,
          platformCommission: 0,
          hotelTotal: 0,
          paidCount: 0,
          unpaidCount: 0,
          shifts: [],
        };
        directWorkerBuckets.set(app.workerId, dw);
      }
      dw.shiftsCount += 1;
      dw.totalHours = roundMoney(dw.totalHours + actualHours);
      dw.totalAmount = roundMoney(dw.totalAmount + workerNetAmount);
      dw.platformCommission = roundMoney(dw.platformCommission + directCommission);
      dw.hotelTotal = roundMoney(dw.hotelTotal + directHotelTotal);
      if (app.payoutStatus === "PAID") dw.paidCount += 1;
      else dw.unpaidCount += 1;
      dw.shifts.push({
        applicationId: app.id,
        shiftId: shift.id,
        date: shift.shiftStart,
        departmentName,
        positionName: shift.position.name,
        actualHours,
        hourlyRate,
        amount: workerNetAmount,
        platformCommission: directCommission,
        hotelTotal: directHotelTotal,
        payoutStatus: app.payoutStatus,
        payoutError: app.payoutError ?? null,
        jumpReceiptUrl: app.jumpReceiptUrl ?? null,
      });
    }

    let bucket = agencyBuckets.get(agencyKey);
    if (!bucket) {
      bucket = {
        agencyId: app.agencyId,
        agencyName,
        agencyLegalName: app.agency?.legalName ?? app.agency?.name ?? null,
        agencyInn: app.agency?.inn ?? null,
        agencyKpp: app.agency?.kpp ?? null,
        agencyEdoId: app.agency?.edoId ?? null,
        agencyAddress: app.agency?.address ?? null,
        contractNumber: link?.contractNumber ?? null,
        contractDate: link?.contractDate ?? null,
        vatRate,
        commissionPct,
        paymentDays: link?.paymentDays ?? 14,
        shiftsCount: 0,
        totalHours: 0,
        subtotal: 0,
        vatAmount: 0,
        totalWithVat: 0,
        commissionAmount: 0,
        groupedLines: [],
      };
      agencyBuckets.set(agencyKey, bucket);
    }

    bucket.shiftsCount += 1;
    bucket.totalHours = roundMoney(bucket.totalHours + actualHours);
    bucket.subtotal = roundMoney(bucket.subtotal + subtotal);
    bucket.vatAmount = roundMoney(bucket.vatAmount + vatAmount);
    bucket.totalWithVat = roundMoney(bucket.totalWithVat + totalWithVat);
    bucket.commissionAmount = roundMoney(bucket.commissionAmount + commissionAmount);

    const line = bucket.groupedLines.find(
      (g) =>
        g.departmentName === departmentName &&
        g.serviceName === serviceName &&
        g.hourlyRate === hourlyRate,
    );
    if (line) {
      line.hours = roundMoney(line.hours + actualHours);
      // Пересчитываем суммы на уровне сгруппированной строки для точной арифметики ФНС 5.03 (УПД)
      line.subtotal = roundMoney(line.hours * line.hourlyRate);
      line.vatAmount = roundMoney((line.subtotal * bucket.vatRate) / 100);
      line.totalWithVat = roundMoney(line.subtotal + line.vatAmount);
    } else {
      bucket.groupedLines.push({
        departmentName,
        serviceName,
        hourlyRate,
        hours: actualHours,
        subtotal,
        vatAmount,
        totalWithVat,
      });
    }
  }

  // Синхронизируем итоги бакетов агентств строго по сгруппированным строкам (исключает ±0.01 ₽ расхождения в УПД)
  for (const bucket of agencyBuckets.values()) {
    bucket.totalHours = roundMoney(bucket.groupedLines.reduce((s, l) => s + l.hours, 0));
    bucket.subtotal = roundMoney(bucket.groupedLines.reduce((s, l) => s + l.subtotal, 0));
    bucket.vatAmount = roundMoney(bucket.groupedLines.reduce((s, l) => s + l.vatAmount, 0));
    bucket.totalWithVat = roundMoney(bucket.groupedLines.reduce((s, l) => s + l.totalWithVat, 0));
    bucket.commissionAmount = roundMoney((bucket.subtotal * bucket.commissionPct) / 100);
  }

  const byAgency = Array.from(agencyBuckets.values()).sort((a, b) => b.subtotal - a.subtotal);
  const agencySummaries = byAgency.filter((a) => a.agencyId !== null);
  const directWorkers = Array.from(directWorkerBuckets.values()).sort(
    (a, b) => b.totalAmount - a.totalAmount,
  );

  const agencyTotals = agencySummaries.reduce(
    (acc, a) => ({
      shiftsCount: acc.shiftsCount + a.shiftsCount,
      totalHours: roundMoney(acc.totalHours + a.totalHours),
      subtotal: roundMoney(acc.subtotal + a.subtotal),
      vatAmount: roundMoney(acc.vatAmount + a.vatAmount),
      totalWithVat: roundMoney(acc.totalWithVat + a.totalWithVat),
      commissionAmount: roundMoney(acc.commissionAmount + a.commissionAmount),
    }),
    { shiftsCount: 0, totalHours: 0, subtotal: 0, vatAmount: 0, totalWithVat: 0, commissionAmount: 0 },
  );

  const directTotals = directWorkers.reduce(
    (acc, w) => {
      const paidAmt = w.shifts
        .filter((s) => s.payoutStatus === "PAID")
        .reduce((s, sh) => s + sh.amount, 0);
      const unpaidAmt = w.shifts
        .filter((s) => s.payoutStatus !== "PAID")
        .reduce((s, sh) => s + sh.amount, 0);
      const unpaidComm = w.shifts
        .filter((s) => s.payoutStatus !== "PAID")
        .reduce((s, sh) => s + sh.platformCommission, 0);
      return {
        workersCount: acc.workersCount + 1,
        shiftsCount: acc.shiftsCount + w.shiftsCount,
        totalHours: roundMoney(acc.totalHours + w.totalHours),
        totalAmount: roundMoney(acc.totalAmount + w.totalAmount),
        platformCommission: roundMoney(acc.platformCommission + w.platformCommission),
        hotelTotal: roundMoney(acc.hotelTotal + w.hotelTotal),
        paidAmount: roundMoney(acc.paidAmount + paidAmt),
        unpaidAmount: roundMoney(acc.unpaidAmount + unpaidAmt),
        unpaidCommission: roundMoney(acc.unpaidCommission + unpaidComm),
        unpaidHotelTotal: roundMoney(acc.unpaidHotelTotal + unpaidAmt + unpaidComm),
      };
    },
    {
      workersCount: 0,
      shiftsCount: 0,
      totalHours: 0,
      totalAmount: 0,
      platformCommission: 0,
      hotelTotal: 0,
      paidAmount: 0,
      unpaidAmount: 0,
      unpaidCommission: 0,
      unpaidHotelTotal: 0,
    },
  );

  const totals = byAgency.reduce(
    (acc, a) => ({
      shiftsCount: acc.shiftsCount + a.shiftsCount,
      totalHours: roundMoney(acc.totalHours + a.totalHours),
      subtotal: roundMoney(acc.subtotal + a.subtotal),
      vatAmount: roundMoney(acc.vatAmount + a.vatAmount),
      totalWithVat: roundMoney(acc.totalWithVat + a.totalWithVat),
      commissionAmount: roundMoney(acc.commissionAmount + a.commissionAmount),
    }),
    { shiftsCount: 0, totalHours: 0, subtotal: 0, vatAmount: 0, totalWithVat: 0, commissionAmount: 0 },
  );

  return { details, byAgency, agencySummaries, directWorkers, agencyTotals, directTotals, totals };
}
