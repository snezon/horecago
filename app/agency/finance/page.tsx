import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { plannedHoursOf } from "@/lib/domain/vms";
import {
  AgencyFinanceBoard,
  type AccrualRow,
  type HotelPayoutSummary,
} from "./AgencyFinanceBoard";

export const dynamic = "force-dynamic";

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default async function AgencyFinancePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const [agencyOrg, links, applications] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId, active: true },
      include: { clientOrg: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.application.findMany({
      where: {
        agencyId,
        status: "HIRED",
      },
      include: {
        worker: { select: { name: true, email: true } },
        shift: {
          include: {
            org: { select: { id: true, name: true } },
            position: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { shift: { shiftStart: "desc" } },
      take: 300,
    }),
  ]);

  const now = new Date();
  const nowMs = now.getTime();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const monthLabel = now.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });

  const accruals: AccrualRow[] = applications.map((a) => {
    const isNoShow = a.outcome === "NO_SHOW";
    const plannedH = plannedHoursOf({
      kind: a.shift.kind,
      shiftStart: a.shift.shiftStart,
      shiftEnd: a.shift.shiftEnd,
      workHoursPerDay: a.shift.workHoursPerDay,
    });
    const hasFact = typeof a.actualMinutes === "number" && a.actualMinutes > 0;
    const hours = isNoShow
      ? 0
      : Math.round((hasFact ? a.actualMinutes! / 60 : plannedH) * 10) / 10;
    const hourlyRate =
      a.quotedHourlyRate ??
      a.shift.hourlyRate ??
      Math.round(a.shift.payment / Math.max(1, plannedH));
    const grossAmount = isNoShow ? 0 : Math.round(hours * hourlyRate);

    let payoutState: AccrualRow["payoutState"];
    if (isNoShow) {
      payoutState = "NO_SHOW";
    } else if (a.payoutStatus === "PAID") {
      payoutState = "PAID";
    } else if (a.supervisorConfirmedAt) {
      payoutState = "TO_PAY";
    } else if (a.shift.shiftStart.getTime() <= nowMs && a.shift.shiftEnd.getTime() > nowMs) {
      payoutState = "IN_PROGRESS";
    } else {
      payoutState = "PENDING_REVIEW";
    }

    return {
      id: a.id,
      workerName: a.worker.name || a.worker.email,
      shiftTitle: a.shift.title,
      positionName: a.shift.position.name,
      hotelId: a.shift.org?.id || "",
      hotelName: a.shift.org?.name || "Отель",
      departmentName: a.shift.department?.name ?? null,
      dateLabel: a.shift.shiftStart.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
      }),
      monthKey: `${a.shift.shiftStart.getFullYear()}-${String(a.shift.shiftStart.getMonth() + 1).padStart(2, "0")}`,
      hours,
      isFactHours: hasFact,
      hourlyRate,
      grossAmount,
      payoutState,
    };
  });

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
    hotelTermsMap.set(l.clientOrgId, {
      hotelId: l.clientOrgId,
      hotelName: l.clientOrg.name,
      contractNumber: l.contractNumber,
      contractDate: l.contractDate,
      vatRate: l.vatRate,
      commissionPct: l.commissionPct,
      paymentDays: l.paymentDays,
    });
  }
  for (const a of applications) {
    const org = a.shift.org;
    if (org && !hotelTermsMap.has(org.id)) {
      hotelTermsMap.set(org.id, {
        hotelId: org.id,
        hotelName: org.name,
        contractNumber: "Открытый рынок",
        contractDate: null,
        vatRate: 0,
        commissionPct: 3,
        paymentDays: 14,
      });
    }
  }

  const hotels: HotelPayoutSummary[] = Array.from(hotelTermsMap.values()).map((l) => {
    const hotelRows = accruals.filter((a) => a.hotelId === l.hotelId);
    const confirmed = hotelRows.filter(
      (a) => a.payoutState === "TO_PAY" || a.payoutState === "PAID",
    );
    const paidRows = confirmed.filter((a) => a.payoutState === "PAID");
    const unpaidRows = confirmed.filter((a) => a.payoutState === "TO_PAY");

    const confirmedHours = confirmed.reduce((s, r) => s + r.hours, 0);
    const baseAmount = confirmed.reduce((s, r) => s + r.grossAmount, 0);
    const vatAmount = Math.round((baseAmount * l.vatRate) / 100);
    const totalWithVat = baseAmount + vatAmount;
    const commissionAmount = Math.round((baseAmount * l.commissionPct) / 100);

    const withVatAndFee = (rows: AccrualRow[]) => {
      const base = rows.reduce((s, r) => s + r.grossAmount, 0);
      const vat = Math.round((base * l.vatRate) / 100);
      const fee = Math.round((base * l.commissionPct) / 100);
      return Math.max(0, base + vat - fee);
    };

    const paidNet = withVatAndFee(paidRows);
    const unpaidNet = withVatAndFee(unpaidRows);
    const netReceivable = paidNet + unpaidNet;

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

  return (
    <AgencyFinanceBoard
      agencyName={agencyOrg?.name || "Агентство"}
      accruals={accruals}
      hotels={hotels}
      monthFrom={toYmd(exportFrom)}
      monthTo={toYmd(exportTo)}
      monthLabel={monthLabel}
    />
  );
}
