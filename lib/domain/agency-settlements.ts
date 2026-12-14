import { prisma } from "@/lib/db";
import { formatRub } from "@/lib/datetime";
import {
  PLATFORM_COMMISSION_PCT,
  PLATFORM_COMMISSION_VAT_PCT,
  roundRub,
} from "@/lib/domain/finance-shared";
import { billableHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { previousCalendarMonth } from "@/lib/domain/monthly-report";
import { notify } from "@/lib/domain/notify";
import { logNonCriticalError } from "@/lib/guards";

const MSK_OFFSET_MS = 3 * 3_600_000;

const RU_MONTHS = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

export function agencySettlementMonthLabel(year: number, month: number): string {
  const name = RU_MONTHS[month - 1] ?? `Месяц ${month}`;
  return `${name} ${year}`;
}

export function agencySettlementMskRange(year: number, month: number): { from: Date; to: Date } {
  const from = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - MSK_OFFSET_MS);
  const to = new Date(Date.UTC(year, month, 1, 0, 0, 0) - MSK_OFFSET_MS - 1);
  return { from, to };
}

export function agencySettlementNumbers(
  year: number,
  month: number,
  agencyOrgId: string,
): { docNumber: string; updNumber: string } {
  const ym = `${year}${String(month).padStart(2, "0")}`;
  const suffix = agencyOrgId.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase().padStart(4, "0");
  return {
    docNumber: `АГ-${ym}-${suffix}`,
    updNumber: `УПД-АГ-${ym}-${suffix}`,
  };
}

export interface AgencySettlementHotelLine {
  hotelId: string;
  hotelName: string;
  hotelInn: string | null;
  shiftsCount: number;
  hours: number;
  grossAmount: number;
  commissionAmount: number;
  netPayout: number;
}

export interface AgencySettlementShiftLine {
  applicationId: string;
  shiftDateIso: string;
  hotelId: string;
  hotelName: string;
  positionName: string;
  departmentName: string;
  workerName: string;
  hours: number;
  hourlyRate: number;
  grossAmount: number;
  commissionPct: number;
  commissionAmount: number;
  netPayout: number;
}

export interface AgencySettlementDetails {
  monthLabel: string;
  hotels: AgencySettlementHotelLine[];
  shifts: AgencySettlementShiftLine[];
}

export function parseAgencySettlementDetails(raw: string): AgencySettlementDetails {
  try {
    const parsed = JSON.parse(raw) as Partial<AgencySettlementDetails>;
    return {
      monthLabel: typeof parsed.monthLabel === "string" ? parsed.monthLabel : "",
      hotels: Array.isArray(parsed.hotels) ? parsed.hotels : [],
      shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
    };
  } catch {
    return { monthLabel: "", hotels: [], shifts: [] };
  }
}

export interface ComputedAgencySettlement {
  agencyOrgId: string;
  year: number;
  month: number;
  docNumber: string;
  updNumber: string;
  periodFrom: Date;
  periodTo: Date;
  shiftsCount: number;
  confirmedHours: number;
  grossAmountRub: number;
  commissionPct: number;
  commissionAmountRub: number;
  commissionWithoutVatRub: number;
  commissionVatPct: number;
  commissionVatRub: number;
  netPayoutRub: number;
  details: AgencySettlementDetails;
}

/**
 * Рассчитывает ежемесячный пакет закрывающих документов по комиссии сервиса Horeca.tech
 * для конкретного HR-агентства за календарный месяц (по МСК).
 */
export async function computeAgencyMonthlySettlement(
  agencyOrgId: string,
  year: number,
  month: number,
): Promise<ComputedAgencySettlement> {
  const { from, to } = agencySettlementMskRange(year, month);
  const { docNumber, updNumber } = agencySettlementNumbers(year, month, agencyOrgId);
  const monthLabel = agencySettlementMonthLabel(year, month);

  const [applications, links] = await Promise.all([
    prisma.application.findMany({
      where: {
        agencyId: agencyOrgId,
        status: "HIRED",
        outcome: { not: "NO_SHOW" },
        OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
        shift: {
          status: { not: "CANCELLED" },
          shiftStart: { gte: from, lte: to },
        },
      },
      include: {
        worker: { select: { name: true, email: true } },
        shift: {
          include: {
            position: { select: { name: true } },
            department: { select: { name: true } },
            org: { select: { id: true, name: true, legalName: true, inn: true } },
            hr: { include: { hrProfile: { select: { hotelName: true } } } },
          },
        },
      },
      orderBy: { shift: { shiftStart: "asc" } },
    }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId },
      select: { clientOrgId: true, commissionPct: true },
    }),
  ]);

  const linkCommByHotel = new Map(links.map((l) => [l.clientOrgId, l.commissionPct]));
  const hotelMap = new Map<string, AgencySettlementHotelLine>();
  const shifts: AgencySettlementShiftLine[] = [];

  let totalHours = 0;
  let totalGross = 0;
  let totalCommission = 0;

  for (const app of applications) {
    const hours = billableHoursOf(app, app.shift);
    if (hours <= 0) continue;

    const hourlyRate = effectiveHourlyRate(app, app.shift);
    const grossAmount = roundRub(hours * hourlyRate);
    if (grossAmount <= 0) continue;

    const hotelId = app.shift.orgId ?? `hr-${app.shift.hrId}`;
    const hotelName =
      app.shift.org?.legalName ||
      app.shift.org?.name ||
      app.shift.hr.hrProfile?.hotelName ||
      "Отель";
    const hotelInn = app.shift.org?.inn ?? null;

    const commissionPct =
      app.snapshotCommissionPct ??
      (app.shift.orgId ? linkCommByHotel.get(app.shift.orgId) : undefined) ??
      PLATFORM_COMMISSION_PCT;
    const commissionAmount = roundRub((grossAmount * commissionPct) / 100);
    const netPayout = roundRub(Math.max(0, grossAmount - commissionAmount));

    totalHours = Math.round((totalHours + hours) * 100) / 100;
    totalGross = roundRub(totalGross + grossAmount);
    totalCommission = roundRub(totalCommission + commissionAmount);

    shifts.push({
      applicationId: app.id,
      shiftDateIso: app.shift.shiftStart.toISOString(),
      hotelId,
      hotelName,
      positionName: app.shift.position.name,
      departmentName: app.snapshotDepartmentName ?? app.shift.department?.name ?? "Без подразделения",
      workerName: app.worker.name || app.worker.email,
      hours,
      hourlyRate,
      grossAmount,
      commissionPct,
      commissionAmount,
      netPayout,
    });

    const prev = hotelMap.get(hotelId) ?? {
      hotelId,
      hotelName,
      hotelInn,
      shiftsCount: 0,
      hours: 0,
      grossAmount: 0,
      commissionAmount: 0,
      netPayout: 0,
    };
    prev.shiftsCount += 1;
    prev.hours = Math.round((prev.hours + hours) * 100) / 100;
    prev.grossAmount = roundRub(prev.grossAmount + grossAmount);
    prev.commissionAmount = roundRub(prev.commissionAmount + commissionAmount);
    prev.netPayout = roundRub(prev.netPayout + netPayout);
    hotelMap.set(hotelId, prev);
  }

  const effectiveCommissionPct =
    totalGross > 0 ? Math.round((totalCommission / totalGross) * 10000) / 100 : PLATFORM_COMMISSION_PCT;
  const commissionVatPct = PLATFORM_COMMISSION_VAT_PCT;
  const commissionVatRub =
    commissionVatPct > 0 && totalCommission > 0
      ? roundRub((totalCommission * commissionVatPct) / (100 + commissionVatPct))
      : 0;
  const commissionWithoutVatRub = roundRub(Math.max(0, totalCommission - commissionVatRub));
  const netPayoutRub = roundRub(Math.max(0, totalGross - totalCommission));

  const hotels = Array.from(hotelMap.values()).sort((a, b) => b.grossAmount - a.grossAmount);

  return {
    agencyOrgId,
    year,
    month,
    docNumber,
    updNumber,
    periodFrom: from,
    periodTo: to,
    shiftsCount: shifts.length,
    confirmedHours: totalHours,
    grossAmountRub: totalGross,
    commissionPct: effectiveCommissionPct,
    commissionAmountRub: totalCommission,
    commissionWithoutVatRub,
    commissionVatPct,
    commissionVatRub,
    netPayoutRub,
    details: {
      monthLabel,
      hotels,
      shifts,
    },
  };
}

/**
 * Идемпотентно создаёт (или при `forceRefresh` пересчитывает, если УПД ещё не отправлен в ЭДО)
 * ежемесячный пакет документов для HR-агентства и при необходимости уведомляет его владельцев.
 */
export async function generateAgencyMonthlySettlement(params: {
  agencyOrgId: string;
  year: number;
  month: number;
  forceRefresh?: boolean;
  notifyAgency?: boolean;
}): Promise<{
  status: "CREATED" | "UPDATED" | "EXISTS" | "SKIPPED";
  settlementId?: string;
  docNumber?: string;
  commissionAmountRub?: number;
}> {
  const existing = await prisma.agencyMonthlySettlement.findUnique({
    where: {
      agencyOrgId_year_month: {
        agencyOrgId: params.agencyOrgId,
        year: params.year,
        month: params.month,
      },
    },
  });

  if (existing && (!params.forceRefresh || existing.edoSentAt)) {
    return {
      status: "EXISTS",
      settlementId: existing.id,
      docNumber: existing.docNumber,
      commissionAmountRub: existing.commissionAmountRub,
    };
  }

  const computed = await computeAgencyMonthlySettlement(
    params.agencyOrgId,
    params.year,
    params.month,
  );
  if (computed.shiftsCount === 0 || computed.grossAmountRub <= 0) {
    return { status: "SKIPPED" };
  }

  const payload = {
    periodFrom: computed.periodFrom,
    periodTo: computed.periodTo,
    shiftsCount: computed.shiftsCount,
    confirmedHours: computed.confirmedHours,
    grossAmountRub: computed.grossAmountRub,
    commissionPct: computed.commissionPct,
    commissionAmountRub: computed.commissionAmountRub,
    commissionWithoutVatRub: computed.commissionWithoutVatRub,
    commissionVatPct: computed.commissionVatPct,
    commissionVatRub: computed.commissionVatRub,
    netPayoutRub: computed.netPayoutRub,
    detailsJson: JSON.stringify(computed.details),
  };

  const record = existing
    ? await prisma.agencyMonthlySettlement.update({
        where: { id: existing.id },
        data: payload,
      })
    : await prisma.agencyMonthlySettlement.create({
        data: {
          agencyOrgId: computed.agencyOrgId,
          year: computed.year,
          month: computed.month,
          docNumber: computed.docNumber,
          updNumber: computed.updNumber,
          ...payload,
        },
      });

  if (params.notifyAgency !== false && !record.notifiedAt) {
    const [agencyOrg, members] = await Promise.all([
      prisma.org.findUnique({ where: { id: params.agencyOrgId }, select: { name: true } }),
      prisma.membership.findMany({
        where: { orgId: params.agencyOrgId, role: { in: ["OWNER", "ADMIN"] } },
        select: { userId: true },
      }),
    ]);

    const monthLabel = computed.details.monthLabel;
    await Promise.all(
      members.map((m) =>
        notify(m.userId, {
          kind: "MONTHLY_REPORT",
          title: `📄 Документы за ${monthLabel}: ${record.docNumber}`,
          body: [
            `Сформирован ежемесячный пакет закрывающих документов для «${agencyOrg?.name || "HR-агентства"}» за ${monthLabel}.`,
            `Подтверждено смен: ${record.shiftsCount} (${record.confirmedHours} ч) на сумму ${formatRub(Math.round(record.grossAmountRub))} ₽.`,
            `Комиссия сервиса Horeca.tech (${record.commissionPct}%): ${formatRub(Math.round(record.commissionAmountRub))} ₽ (в т.ч. НДС ${record.commissionVatPct}% — ${record.commissionVatRub.toFixed(2)} ₽).`,
            `В кабинете доступны Отчёт агента (PDF) и УПД № ${record.updNumber} (PDF и XML ФНС 5.03 для Диадок).`,
          ].join("\n"),
          url: "/agency/finance?tab=documents",
          buttonText: "Открыть документы",
        }).catch((err) => logNonCriticalError("agency.settlement.notify", err)),
      ),
    );

    await prisma.agencyMonthlySettlement.update({
      where: { id: record.id },
      data: { notifiedAt: new Date() },
    });
  }

  return {
    status: existing ? "UPDATED" : "CREATED",
    settlementId: record.id,
    docNumber: record.docNumber,
    commissionAmountRub: record.commissionAmountRub,
  };
}

/**
 * Автоматически генерирует ежемесячные пакеты документов по всем HR-агентствам
 * за указанный месяц (по умолчанию — прошлый календарный месяц по МСК, для запуска 1-го числа).
 */
export async function generateAllAgencyMonthlySettlements(params?: {
  year?: number;
  month?: number;
  forceRefresh?: boolean;
  notifyAgencies?: boolean;
}): Promise<{
  year: number;
  month: number;
  monthLabel: string;
  created: number;
  updated: number;
  existing: number;
  skipped: number;
  totalCommissionRub: number;
}> {
  const target =
    params?.year && params?.month
      ? { year: params.year, month: params.month }
      : previousCalendarMonth();

  const { from, to } = agencySettlementMskRange(target.year, target.month);
  const monthLabel = agencySettlementMonthLabel(target.year, target.month);

  // Берём все агентства, у которых были подтверждённые смены в целевом месяце
  const distinctAgencies = await prisma.application.findMany({
    where: {
      agencyId: { not: null },
      status: "HIRED",
      outcome: { not: "NO_SHOW" },
      OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
      shift: {
        status: { not: "CANCELLED" },
        shiftStart: { gte: from, lte: to },
      },
    },
    select: { agencyId: true },
    distinct: ["agencyId"],
  });

  let created = 0;
  let updated = 0;
  let existing = 0;
  let skipped = 0;
  let totalCommissionRub = 0;

  for (const row of distinctAgencies) {
    if (!row.agencyId) continue;
    const res = await generateAgencyMonthlySettlement({
      agencyOrgId: row.agencyId,
      year: target.year,
      month: target.month,
      forceRefresh: params?.forceRefresh,
      notifyAgency: params?.notifyAgencies ?? true,
    });
    if (res.status === "CREATED") created += 1;
    else if (res.status === "UPDATED") updated += 1;
    else if (res.status === "EXISTS") existing += 1;
    else skipped += 1;
    if (res.commissionAmountRub) {
      totalCommissionRub = roundRub(totalCommissionRub + res.commissionAmountRub);
    }
  }

  return {
    year: target.year,
    month: target.month,
    monthLabel,
    created,
    updated,
    existing,
    skipped,
    totalCommissionRub,
  };
}
