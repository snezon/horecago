import { prisma } from "@/lib/db";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { parsePermissions } from "@/lib/domain/permissions";

export interface MonthlyReportSummary {
  orgId: string;
  orgName: string;
  year: number;
  month: number; // 1..12
  monthLabel: string;
  departmentFilter: string | null;
  closedShiftsCount: number;
  workerExitsCount: number;
  noShowCount: number;
  totalHours: number;
  subtotal: number;
  totalWithVat: number;
  topDepartments: Array<{ name: string; hours: number; totalWithVat: number; exits: number }>;
}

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

const MSK_OFFSET_MS = 3 * 3_600_000;

export function previousCalendarMonth(now: Date = new Date()): { year: number; month: number } {
  // Считаем календарный месяц строго по московскому времени (UTC+3), а не по UTC-часам сервера
  const msk = new Date(now.getTime() + MSK_OFFSET_MS);
  const y = msk.getUTCFullYear();
  const m = msk.getUTCMonth(); // 0..11; 0 = January
  if (m === 0) return { year: y - 1, month: 12 };
  return { year: y, month: m };
}

function mskMonthRange(year: number, month: number): { from: Date; to: Date } {
  const from = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - MSK_OFFSET_MS);
  const to = new Date(Date.UTC(year, month, 1, 0, 0, 0) - MSK_OFFSET_MS - 1);
  return { from, to };
}

type TimesheetDetailRow = Awaited<ReturnType<typeof buildHotelTimesheet>>["details"][number];

function summarizeTimesheetRows(params: {
  org: { id: string; name: string };
  year: number;
  month: number;
  details: TimesheetDetailRow[];
  departmentFilter?: string | null;
}): MonthlyReportSummary {
  const deptFilter = params.departmentFilter?.trim() || null;
  const rows = deptFilter
    ? params.details.filter(
        (d) => d.departmentName.toLowerCase() === deptFilter.toLowerCase(),
      )
    : params.details;

  const workedRows = rows.filter((r) => r.outcome !== "NO_SHOW" && r.actualHours > 0);
  const noShowCount = rows.filter((r) => r.outcome === "NO_SHOW").length;
  const uniqueShiftIds = new Set(workedRows.map((r) => r.shiftId));

  let totalHours = 0;
  let subtotal = 0;
  let totalWithVat = 0;
  const byDept = new Map<string, { name: string; hours: number; totalWithVat: number; exits: number }>();

  for (const r of workedRows) {
    totalHours += r.actualHours;
    subtotal += r.subtotal;
    totalWithVat += r.totalWithVat;
    const prev = byDept.get(r.departmentName) ?? {
      name: r.departmentName,
      hours: 0,
      totalWithVat: 0,
      exits: 0,
    };
    prev.hours += r.actualHours;
    prev.totalWithVat += r.totalWithVat;
    prev.exits += 1;
    byDept.set(r.departmentName, prev);
  }

  const topDepartments = Array.from(byDept.values())
    .sort((a, b) => b.totalWithVat - a.totalWithVat)
    .slice(0, 4)
    .map((d) => ({
      ...d,
      hours: Math.round(d.hours * 10) / 10,
      totalWithVat: Math.round(d.totalWithVat),
    }));

  const monthName = RU_MONTHS[params.month - 1] ?? `Месяц ${params.month}`;

  return {
    orgId: params.org.id,
    orgName: params.org.name,
    year: params.year,
    month: params.month,
    monthLabel: `${monthName} ${params.year}`,
    departmentFilter: deptFilter,
    closedShiftsCount: uniqueShiftIds.size,
    workerExitsCount: workedRows.length,
    noShowCount,
    totalHours: Math.round(totalHours * 10) / 10,
    subtotal: Math.round(subtotal),
    totalWithVat: Math.round(totalWithVat),
    topDepartments,
  };
}

export async function buildHotelMonthlyReport(params: {
  orgId: string;
  year: number;
  month: number; // 1..12
  departmentFilter?: string | null;
}): Promise<MonthlyReportSummary | null> {
  const org = await prisma.org.findUnique({
    where: { id: params.orgId },
    select: { id: true, name: true },
  });
  if (!org) return null;

  const { from, to } = mskMonthRange(params.year, params.month);
  const ts = await buildHotelTimesheet({ orgId: org.id, from, to });

  return summarizeTimesheetRows({
    org,
    year: params.year,
    month: params.month,
    details: ts.details,
    departmentFilter: params.departmentFilter,
  });
}

export function formatMonthlyReportMessage(
  report: MonthlyReportSummary,
  hotelWide?: MonthlyReportSummary | null,
): { title: string; body: string } {
  const scope = report.departmentFilter
    ? `${report.orgName} · ${report.departmentFilter}`
    : report.orgName;
  const title = `📊 Отчёт за ${report.monthLabel}: ${scope}`;

  const lines: string[] = [
    `Итоги за ${report.monthLabel} (${scope}):`,
    `• Закрыто смен: ${report.closedShiftsCount} (выходов сотрудников: ${report.workerExitsCount})`,
    `• Отработано часов: ${report.totalHours} ч`,
    `• Сумма к оплате: ${formatRub(report.totalWithVat)} ₽${
      report.totalWithVat !== report.subtotal
        ? ` (без НДС: ${formatRub(report.subtotal)} ₽)`
        : ""
    }`,
  ];

  if (report.noShowCount > 0) {
    lines.push(`• Невыходы: ${report.noShowCount}`);
  }

  if (!report.departmentFilter && report.topDepartments.length > 0) {
    lines.push("");
    lines.push("По службам:");
    for (const d of report.topDepartments) {
      lines.push(`— ${d.name}: ${d.exits} вых., ${d.hours} ч · ${formatRub(d.totalWithVat)} ₽`);
    }
  } else if (
    report.departmentFilter &&
    hotelWide &&
    hotelWide.workerExitsCount !== report.workerExitsCount
  ) {
    lines.push("");
    lines.push(
      `Всего по отелю «${hotelWide.orgName}»: ${hotelWide.closedShiftsCount} смен, ${hotelWide.totalHours} ч · ${formatRub(hotelWide.totalWithVat)} ₽`,
    );
  }

  return { title, body: lines.join("\n") };
}

/**
 * Рассылает ежемесячный отчёт HR и супервайзерам конкретного отеля
 * (в Telegram, MAX, email и раздел «Уведомления»).
 */
export async function sendHotelMonthlyReport(params: {
  orgId: string;
  year: number;
  month: number;
  force?: boolean;
}): Promise<{ sent: number; skipped: number; totalHours: number; totalWithVat: number }> {
  const org = await prisma.org.findUnique({
    where: { id: params.orgId },
    select: { id: true, name: true },
  });
  if (!org) {
    return { sent: 0, skipped: 0, totalHours: 0, totalWithVat: 0 };
  }

  // Загружаем табель отеля ровно один раз и переиспользуем его в памяти для всех супервайзеров
  const { from, to } = mskMonthRange(params.year, params.month);
  const ts = await buildHotelTimesheet({ orgId: org.id, from, to });

  const hotelReport = summarizeTimesheetRows({
    org,
    year: params.year,
    month: params.month,
    details: ts.details,
  });

  // При автоматической рассылке не спамим отели, у которых за месяц 0 смен и 0 часов
  if (!params.force && hotelReport.workerExitsCount === 0 && hotelReport.noShowCount === 0) {
    return { sent: 0, skipped: 0, totalHours: 0, totalWithVat: 0 };
  }

  const members = await prisma.membership.findMany({
    where: { orgId: params.orgId },
    select: { userId: true, role: true, permissions: true, department: true },
  });

  const periodKey = `${params.year}-${String(params.month).padStart(2, "0")}`;
  const fromStr = `${periodKey}-01`;
  const lastDay = new Date(params.year, params.month, 0).getDate();
  const toStr = `${periodKey}-${String(lastDay).padStart(2, "0")}`;

  let sent = 0;
  let skipped = 0;

  for (const m of members) {
    try {
      const perms = parsePermissions(m.permissions);
      const isRelevant =
        m.role === "OWNER" ||
        m.role === "ADMIN" ||
        m.role === "SUPERVISOR" ||
        perms.includes("TIMESHEET") ||
        perms.includes("ANALYTICS") ||
        perms.includes("AGENCIES") ||
        perms.includes("CHECKIN") ||
        perms.includes("SHIFTS");

      if (!isRelevant) continue;

      const dedupeKey = !params.force
        ? `MONTHLY_REPORT:${m.userId}:${params.orgId}:${periodKey}`
        : undefined;

      // Анти-дубль для cron с учётом конкретного отеля (HR с 2+ отелями получит отчёт по каждому)
      if (!params.force) {
        const alreadySent = await prisma.notification.findFirst({
          where: {
            OR: [
              ...(dedupeKey ? [{ dedupeKey }] : []),
              {
                userId: m.userId,
                kind: "MONTHLY_REPORT",
                AND: [
                  { title: { contains: hotelReport.monthLabel } },
                  { title: { contains: hotelReport.orgName } },
                ],
              },
            ],
          },
          select: { id: true },
        });
        if (alreadySent) {
          skipped += 1;
          continue;
        }
      }

      const isSupervisorWithDept =
        m.role === "SUPERVISOR" && Boolean(m.department?.trim()) && !perms.includes("TIMESHEET");

      let targetReport = hotelReport;
      if (isSupervisorWithDept) {
        const deptReport = summarizeTimesheetRows({
          org,
          year: params.year,
          month: params.month,
          details: ts.details,
          departmentFilter: m.department,
        });
        // Не раскрываем супервайзеру чужие отделы и общий бюджет отеля при отсутствии активности его службы
        if (!params.force && deptReport.workerExitsCount === 0 && deptReport.noShowCount === 0) {
          skipped += 1;
          continue;
        }
        targetReport = deptReport;
      }

      const { title, body } = formatMonthlyReportMessage(targetReport, null);

      const targetUrl =
        m.role === "OWNER" || m.role === "ADMIN" || perms.includes("TIMESHEET")
          ? `/hr/timesheet?from=${fromStr}&to=${toStr}`
          : "/hr/checkin";

      const res = await notify(m.userId, {
        kind: "MONTHLY_REPORT",
        title,
        body,
        url: targetUrl,
        buttonText:
          m.role === "OWNER" || perms.includes("TIMESHEET")
            ? "Открыть табель за месяц"
            : "Открыть кабинет",
        dedupeKey,
      });

      if (res.saved) sent += 1;
      else skipped += 1;
    } catch (err) {
      console.error("[cron:monthly-report] member notify failed", {
        orgId: params.orgId,
        userId: m.userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    sent,
    skipped,
    totalHours: hotelReport.totalHours,
    totalWithVat: hotelReport.totalWithVat,
  };
}

/**
 * Рассылает ежемесячные отчёты за прошлый месяц всем отелям платформы.
 */
export async function sendAllHotelsMonthlyReports(params?: {
  year?: number;
  month?: number;
  force?: boolean;
}): Promise<{ orgsProcessed: number; notificationsSent: number; skipped: number; period: string }> {
  const prev = previousCalendarMonth(new Date());
  const year = params?.year ?? prev.year;
  const month = params?.month ?? prev.month;

  const orgs = await prisma.org.findMany({
    where: { type: "CLIENT" },
    select: { id: true },
  });

  let notificationsSent = 0;
  let skipped = 0;

  for (const org of orgs) {
    try {
      const r = await sendHotelMonthlyReport({
        orgId: org.id,
        year,
        month,
        force: params?.force,
      });
      notificationsSent += r.sent;
      skipped += r.skipped;
    } catch (err) {
      console.error("[cron:monthly-report] org report failed", {
        orgId: org.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    orgsProcessed: orgs.length,
    notificationsSent,
    skipped,
    period: `${year}-${String(month).padStart(2, "0")}`,
  };
}
