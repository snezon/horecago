import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { billableHoursOf, effectiveHourlyRate, plannedHoursOf } from "@/lib/domain/vms";
import {
  netRateForProvider,
  PLATFORM_COMMISSION_PCT,
  splitHotelPayment,
} from "@/lib/domain/finance";
import { mskMonthBounds, mskYmd } from "@/lib/datetime";
import { agencySettlementMonthLabel } from "@/lib/domain/agency-settlements";
import { assessAgencyPayoutRequisites } from "@/lib/domain/agency-requisites";
import {
  AgencyFinanceBoard,
  type AccrualRow,
  type AgencyPayoutRequestRow,
  type AgencySettlementRow,
  type HotelPayoutSummary,
} from "./AgencyFinanceBoard";

export const dynamic = "force-dynamic";

function toYmd(d: Date): string {
  return mskYmd(d);
}

function buildPeriodOptions(now: Date): Array<{ value: string; label: string }> {
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const baseYear = mskNow.getUTCFullYear();
  const baseMonth = mskNow.getUTCMonth();
  const opts: Array<{ value: string; label: string }> = [
    { value: "quarter", label: "Последние 3 месяца" },
  ];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(baseYear, baseMonth - i, 15));
    const val = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "Europe/Moscow" });
    opts.push({ value: val, label: label.charAt(0).toUpperCase() + label.slice(1) });
  }
  opts.push({ value: "year", label: "Последние 12 месяцев" });
  return opts;
}

function resolvePeriodRange(period: string | undefined, now: Date): {
  key: string;
  label: string;
  start: Date;
  end: Date;
} {
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const curYear = mskNow.getUTCFullYear();
  const curMonth = mskNow.getUTCMonth();
  const m = (period ?? "").match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const year = Number(m[1]);
    const monthIdx = Number(m[2]) - 1;
    if (year >= 2020 && year <= 2100 && monthIdx >= 0 && monthIdx <= 11) {
      const bounds = mskMonthBounds(year, monthIdx);
      const mid = new Date(Date.UTC(year, monthIdx, 15));
      const raw = mid.toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "Europe/Moscow" });
      return {
        key: `${year}-${String(monthIdx + 1).padStart(2, "0")}`,
        label: raw.charAt(0).toUpperCase() + raw.slice(1),
        start: bounds.start,
        end: bounds.end,
      };
    }
  }
  const endBounds = mskMonthBounds(curYear, curMonth);
  if (period === "year") {
    const startRef = new Date(Date.UTC(curYear, curMonth - 11, 15));
    const startBounds = mskMonthBounds(startRef.getUTCFullYear(), startRef.getUTCMonth());
    return { key: "year", label: "Последние 12 месяцев", start: startBounds.start, end: endBounds.end };
  }
  const startRef = new Date(Date.UTC(curYear, curMonth - 2, 15));
  const startBounds = mskMonthBounds(startRef.getUTCFullYear(), startRef.getUTCMonth());
  return { key: "quarter", label: "Последние 3 месяца", start: startBounds.start, end: endBounds.end };
}

export default async function AgencyFinancePage({
  searchParams,
}: {
  searchParams?: { period?: string; tab?: string; payoutOk?: string; payoutErr?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const now = new Date();
  const period = resolvePeriodRange(searchParams?.period, now);
  const periodOptions = buildPeriodOptions(now);
  const initialTab =
    searchParams?.tab === "documents" ||
    searchParams?.tab === "accruals" ||
    searchParams?.tab === "workers"
      ? searchParams.tab
      : "payouts";

  const [agencyOrg, links, applications, rawSettlements, rawPayoutRequests, allReadyApps] =
    await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    // Загружаем все договоры (вкл. деактивированные), чтобы исторические смены считались по их НДС/комиссии
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId },
      include: { clientOrg: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.application.findMany({
      where: {
        agencyId,
        status: "HIRED",
        shift: {
          status: { not: "CANCELLED" },
          shiftStart: { gte: period.start, lte: period.end },
        },
      },
      include: {
        worker: {
          select: {
            id: true,
            name: true,
            workerProfile: { select: { taxStatus: true, inn: true } },
          },
        },
        shift: {
          include: {
            org: { select: { id: true, name: true } },
            position: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { shift: { shiftStart: "desc" } },
      take: 2500,
    }),
    prisma.agencyMonthlySettlement.findMany({
      where: { agencyOrgId: agencyId },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 24,
    }),
    prisma.agencyPayoutRequest.findMany({
      where: { agencyOrgId: agencyId, status: { not: "CANCELLED" } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.application.findMany({
      where: {
        agencyId,
        status: "HIRED",
        payoutStatus: { in: ["PENDING", "READY"] },
        outcome: { not: "NO_SHOW" },
        OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
        shift: { status: { not: "CANCELLED" } },
      },
      include: { shift: true },
    }),
  ]);

  const nowMs = now.getTime();
  const monthStart = period.start;
  const monthEnd = period.end;
  const monthLabel = period.label;

  const linkByHotel = new Map(links.map((l) => [l.clientOrgId, l]));
  const roundMoney = (n: number) => Math.round(n * 100) / 100;

  type AccrualWithSnapshot = AccrualRow & {
    vatRate: number;
    commissionPct: number;
    vatAmount: number;
    commissionAmount: number;
  };

  const accrualsWithSnap: AccrualWithSnapshot[] = applications.map((a) => {
    const isNoShow = a.outcome === "NO_SHOW";
    const plannedH = plannedHoursOf({
      kind: a.shift.kind,
      shiftStart: a.shift.shiftStart,
      shiftEnd: a.shift.shiftEnd,
      workHoursPerDay: a.shift.workHoursPerDay,
    });
    const isConfirmed = Boolean(a.supervisorConfirmedAt || a.outcome === "SHOWED");
    const hasFact = typeof a.actualMinutes === "number";
    const hours = isNoShow
      ? 0
      : isConfirmed
        ? billableHoursOf(
            { outcome: a.outcome, actualMinutes: a.actualMinutes },
            a.shift,
          )
        : Math.round((hasFact ? a.actualMinutes! / 60 : plannedH) * 100) / 100;
    const hotelRate = effectiveHourlyRate(
      {
        quotedHourlyRate: a.quotedHourlyRate,
        snapshotHourlyRate: a.snapshotHourlyRate,
      },
      a.shift,
    );
    const hotelId = a.shift.org?.id || "";
    const hotelLink = hotelId ? linkByHotel.get(hotelId) : undefined;
    // Единая комиссия Horeca.tech 10% по агентской оферте — удерживается из цены смены,
    // агентство видит и получает нетто-ставку (−10%) напрямую от Horeca.tech.
    const vatRate = a.snapshotVatRate ?? hotelLink?.vatRate ?? 0;
    const commissionPct = PLATFORM_COMMISSION_PCT;
    const hotelGross = isNoShow ? 0 : roundMoney(hours * hotelRate);
    const split = splitHotelPayment(hotelGross, commissionPct);
    const hourlyRate = netRateForProvider(hotelRate, commissionPct);
    const grossAmount = split.providerAmount;
    const commissionAmount = split.platformCommission;
    const vatAmount = roundMoney((grossAmount * vatRate) / 100);

    let payoutState: AccrualRow["payoutState"];
    if (isNoShow) {
      payoutState = "NO_SHOW";
    } else if (a.payoutStatus === "PAID") {
      payoutState = "PAID";
    } else if (a.payoutStatus === "PROCESSING") {
      payoutState = "PROCESSING";
    } else if (a.supervisorConfirmedAt || a.outcome === "SHOWED") {
      payoutState = "TO_PAY";
    } else if (a.shift.shiftStart.getTime() <= nowMs && a.shift.shiftEnd.getTime() > nowMs) {
      payoutState = "IN_PROGRESS";
    } else {
      payoutState = "PENDING_REVIEW";
    }

    const rawTax = a.worker.workerProfile?.taxStatus;
    const workerTaxStatus: AccrualRow["workerTaxStatus"] =
      rawTax === "GPH_TK"
        ? "GPH_TK"
        : rawTax === "IP"
          ? "IP"
          : rawTax === "IP_NPD"
            ? "IP_NPD"
            : "NPD";

    return {
      id: a.id,
      workerId: a.worker.id,
      workerName: a.worker.name || "Исполнитель",
      workerTaxStatus,
      workerInn: a.worker.workerProfile?.inn ?? null,
      shiftTitle: a.shift.title,
      positionName: a.shift.position.name,
      hotelId,
      hotelName: a.shift.org?.name || "Отель",
      departmentName: a.snapshotDepartmentName ?? a.shift.department?.name ?? null,
      dateLabel: a.shift.shiftStart.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        timeZone: "Europe/Moscow",
      }),
      monthKey: mskYmd(a.shift.shiftStart).slice(0, 7),
      hours,
      isFactHours: hasFact,
      hourlyRate,
      grossAmount,
      payoutState,
      vatRate,
      commissionPct,
      vatAmount,
      commissionAmount,
    };
  });

  const accruals: AccrualRow[] = accrualsWithSnap.map(
    ({ vatRate: _v, commissionPct: _c, vatAmount: _va, commissionAmount: _ca, ...row }) => row,
  );

  // Объединяем отели-партнёры по договору и отели с открытого рынка,
  // по которым у агентства уже есть подтверждённые или назначенные смены.
  type HotelTerms = {
    hotelId: string;
    hotelName: string;
    contractNumber: string | null;
    contractDate: string | null;
    vatRate: number;
    commissionPct: number;
    paymentDays: number;
  };
  const hotelTermsMap = new Map<string, HotelTerms>();
  for (const l of links) {
    if (!l.active) continue;
    hotelTermsMap.set(l.clientOrgId, {
      hotelId: l.clientOrgId,
      hotelName: l.clientOrg.name,
      contractNumber: l.contractNumber,
      contractDate: l.contractDate,
      vatRate: l.vatRate,
      commissionPct: PLATFORM_COMMISSION_PCT,
      paymentDays: l.paymentDays,
    });
  }
  for (const a of applications) {
    const org = a.shift.org;
    if (org && !hotelTermsMap.has(org.id)) {
      const inactiveLink = linkByHotel.get(org.id);
      hotelTermsMap.set(org.id, {
        hotelId: org.id,
        hotelName: org.name,
        contractNumber: inactiveLink?.contractNumber ?? "Оферта Horeca.tech",
        contractDate: inactiveLink?.contractDate ?? null,
        vatRate: inactiveLink?.vatRate ?? 0,
        commissionPct: PLATFORM_COMMISSION_PCT,
        paymentDays: inactiveLink?.paymentDays ?? 14,
      });
    }
  }

  const hotels: HotelPayoutSummary[] = Array.from(hotelTermsMap.values()).map((l) => {
    const hotelRows = accrualsWithSnap.filter((a) => a.hotelId === l.hotelId);
    const confirmed = hotelRows.filter(
      (a) =>
        a.payoutState === "TO_PAY" ||
        a.payoutState === "PAID" ||
        a.payoutState === "PROCESSING",
    );
    const paidRows = confirmed.filter((a) => a.payoutState === "PAID");
    const unpaidRows = confirmed.filter(
      (a) => a.payoutState === "TO_PAY" || a.payoutState === "PROCESSING",
    );

    const confirmedHours = roundMoney(confirmed.reduce((s, r) => s + r.hours, 0));
    const baseAmount = roundMoney(confirmed.reduce((s, r) => s + r.grossAmount, 0));
    const vatAmount = roundMoney(confirmed.reduce((s, r) => s + r.vatAmount, 0));
    const totalWithVat = roundMoney(baseAmount + vatAmount);
    const commissionAmount = roundMoney(confirmed.reduce((s, r) => s + r.commissionAmount, 0));
    // В агентской модели baseAmount уже очищен от 10% комиссии Horeca.tech — к получению идёт 100% суммы агентства
    const netReceivable = totalWithVat;

    const paidBase = roundMoney(paidRows.reduce((s, r) => s + r.grossAmount, 0));
    const paidVat = roundMoney(paidRows.reduce((s, r) => s + r.vatAmount, 0));
    const paidNet = roundMoney(paidBase + paidVat);
    const unpaidNet = Math.max(0, roundMoney(netReceivable - paidNet));

    const paymentStatus: HotelPayoutSummary["paymentStatus"] =
      confirmed.length === 0
        ? "EMPTY"
        : unpaidRows.length === 0
          ? "PAID"
          : paidRows.length > 0
            ? "PARTIAL"
            : "UNPAID";

    return {
      hotelId: l.hotelId,
      hotelName: l.hotelName,
      contractNumber: l.contractNumber,
      contractDate: l.contractDate,
      vatRate: l.vatRate,
      commissionPct: l.commissionPct,
      paymentDays: l.paymentDays,
      confirmedHours,
      baseAmount,
      vatAmount,
      totalWithVat,
      commissionAmount,
      netReceivable,
      paidNet,
      unpaidNet,
      paymentStatus,
    };
  });

  // Диапазон выгрузки УПД/1С: если есть подтверждённые смены — охватываем их период,
  // иначе берём текущий месяц (чтобы прошлый месяц не возвращал 400).
  const confirmedDates = applications
    .filter((a) => a.supervisorConfirmedAt && a.outcome !== "NO_SHOW")
    .map((a) => a.shift.shiftStart.getTime());
  const exportFrom =
    confirmedDates.length > 0
      ? new Date(Math.min(monthStart.getTime(), ...confirmedDates))
      : monthStart;
  const exportTo =
    confirmedDates.length > 0
      ? new Date(Math.max(monthEnd.getTime(), ...confirmedDates))
      : monthEnd;

  const settlements: AgencySettlementRow[] = rawSettlements.map((s) => ({
    id: s.id,
    year: s.year,
    month: s.month,
    monthLabel: agencySettlementMonthLabel(s.year, s.month),
    docNumber: s.docNumber,
    updNumber: s.updNumber,
    shiftsCount: s.shiftsCount,
    confirmedHours: s.confirmedHours,
    grossAmountRub: s.grossAmountRub,
    commissionPct: s.commissionPct,
    commissionAmountRub: s.commissionAmountRub,
    commissionVatPct: s.commissionVatPct,
    commissionVatRub: s.commissionVatRub,
    edoSentLabel: s.edoSentAt
      ? s.edoSentAt.toLocaleDateString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "Europe/Moscow",
        })
      : null,
  }));

  let payoutReadyAmount = 0;
  let payoutReadyShiftsCount = 0;
  for (const app of allReadyApps) {
    const h = billableHoursOf({ outcome: app.outcome, actualMinutes: app.actualMinutes }, app.shift);
    if (h <= 0) continue;
    const rate = effectiveHourlyRate(
      { quotedHourlyRate: app.quotedHourlyRate, snapshotHourlyRate: app.snapshotHourlyRate },
      app.shift,
    );
    const gross = roundMoney(h * rate);
    if (gross <= 0) continue;
    const commPct =
      app.snapshotCommissionPct ??
      (app.shift.orgId ? linkByHotel.get(app.shift.orgId)?.commissionPct : undefined) ??
      PLATFORM_COMMISSION_PCT;
    payoutReadyAmount = roundMoney(payoutReadyAmount + splitHotelPayment(gross, commPct).providerAmount);
    payoutReadyShiftsCount += 1;
  }

  const reqCheck = agencyOrg
    ? assessAgencyPayoutRequisites(agencyOrg)
    : { ready: false, missing: ["реквизиты агентства"] };
  const accountLast4 = agencyOrg?.bankAccount ? agencyOrg.bankAccount.replace(/\D/g, "").slice(-4) : null;

  const payoutRequests: AgencyPayoutRequestRow[] = rawPayoutRequests.map((r) => ({
    id: r.id,
    requestNumber: r.requestNumber,
    status: r.status === "PAID" ? "PAID" : "PENDING",
    shiftsCount: r.shiftsCount,
    confirmedHours: r.confirmedHours,
    grossAmountRub: r.grossAmountRub,
    commissionPct: r.commissionPct,
    commissionAmountRub: r.commissionAmountRub,
    netPayoutRub: r.netPayoutRub,
    createdLabel: r.createdAt.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Europe/Moscow",
    }),
    paidLabel: r.paidAt
      ? r.paidAt.toLocaleDateString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "Europe/Moscow",
        })
      : null,
  }));

  return (
    <AgencyFinanceBoard
      agencyName={agencyOrg?.name || "Агентство"}
      accruals={accruals}
      hotels={hotels}
      settlements={settlements}
      payoutRequests={payoutRequests}
      payoutReadyAmount={payoutReadyAmount}
      payoutReadyShiftsCount={payoutReadyShiftsCount}
      requisitesReady={reqCheck.ready}
      accountLast4={accountLast4}
      payoutOk={searchParams?.payoutOk}
      payoutErr={searchParams?.payoutErr}
      initialTab={initialTab}
      monthFrom={toYmd(exportFrom)}
      monthTo={toYmd(exportTo)}
      monthLabel={monthLabel}
      periodKey={period.key}
      periodOptions={periodOptions}
    />
  );
}
