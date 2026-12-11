import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import { detectShiftAnomalies } from "@/lib/domain/bruno";
import { formatRub } from "@/lib/datetime";
import { initialsOf } from "@/lib/format";
import { CheckinBoardClient, type CheckinItemProps } from "./CheckinRow";

export const dynamic = "force-dynamic";

function timeHm(d: Date): string {
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

export default async function CheckinBoardPage({
  searchParams,
}: {
  searchParams: { step?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("CHECKIN")) redirect("/hr");

  const now = new Date();
  const startFilter = new Date(now.getTime() - 14 * 86_400_000);
  const endFilter = new Date(now.getTime() + 4 * 86_400_000);

  const scopedDept =
    ctx.membership.role === "SUPERVISOR" &&
    !ctx.can("AGENCIES") &&
    ctx.membership.department?.trim()
      ? ctx.membership.department.trim().toLowerCase()
      : null;

  // В SQLite сравнение кириллицы регистрозависимо, поэтому сопоставляем отделы по id через JS
  let scopedDeptIds: string[] | null = null;
  if (scopedDept) {
    const orgDepts = await prisma.department.findMany({
      where: { orgId: ctx.org.id },
      select: { id: true, name: true },
    });
    scopedDeptIds = orgDepts
      .filter((d) => d.name.trim().toLowerCase() === scopedDept)
      .map((d) => d.id);
  }

  const allApps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      shift: {
        orgId: ctx.org.id,
        shiftEnd: { gte: startFilter },
        shiftStart: { lte: endFilter },
        ...(scopedDeptIds ? { departmentId: { in: scopedDeptIds } } : {}),
      },
    },
    include: {
      worker: true,
      shift: { include: { position: true, department: true } },
    },
    orderBy: [{ shift: { shiftStart: "desc" } }],
    take: 250,
  });
  const apps = allApps.filter((a) => canAccessDepartment(ctx, a.shift.department?.name));

  const workerIds = Array.from(new Set(apps.map((a) => a.workerId)));
  const clearances = workerIds.length
    ? await prisma.workerOrgClearance.findMany({
        where: { orgId: ctx.org.id, workerId: { in: workerIds } },
      })
    : [];
  const clearanceByWorker = new Map(clearances.map((c) => [c.workerId, c]));

  const arrivalWithTs: Array<{ item: CheckinItemProps; startMs: number }> = [];
  const closeItems: CheckinItemProps[] = [];
  const doneItems: CheckinItemProps[] = [];

  let confirmedHours = 0;
  let confirmedBudget = 0;

  for (const a of apps) {
    const planned = plannedHoursOf(a.shift);
    const actualH =
      a.actualMinutes != null ? Math.round((a.actualMinutes / 60) * 100) / 100 : planned;
    const rate = effectiveHourlyRate(a, a.shift);
    const isDone = Boolean(a.supervisorConfirmedAt || a.outcome);
    const forgotCheckout =
      Boolean(a.checkedInAt) &&
      !isDone &&
      now.getTime() > a.shift.shiftEnd.getTime() + 2 * 3_600_000;
    const anomalies =
      a.outcome === "NO_SHOW"
        ? []
        : detectShiftAnomalies({
            actualMinutes: a.actualMinutes,
            plannedMinutes: Math.round(planned * 60),
            remarks: forgotCheckout ? "Завершена принудительно" : null,
          });

    if (isDone && a.outcome !== "NO_SHOW") {
      confirmedHours += actualH;
      confirmedBudget += actualH * rate;
    }

    const mode: CheckinItemProps["mode"] = isDone
      ? "DONE"
      : a.checkedInAt
        ? "CLOSE"
        : "ARRIVAL";

    const workerName = a.worker.name || "Исполнитель";
    const cl = clearanceByWorker.get(a.workerId);
    const maxAllowedHours =
      a.shift.kind === "HOURLY" ? Math.max(24, Math.ceil(planned * 2)) : 240;
    const isLockedPayout = a.payoutStatus === "PAID" || a.payoutStatus === "PROCESSING";
    const canCheckIn =
      !isLockedPayout && now.getTime() >= a.shift.shiftStart.getTime() - 4 * 3_600_000;
    const canMarkNoShow = !isLockedPayout && now.getTime() >= a.shift.shiftStart.getTime();

    const item: CheckinItemProps = {
      id: a.id,
      workerName,
      initials: initialsOf(workerName),
      positionName: a.shift.position.name,
      departmentName: a.shift.department?.name ?? ctx.org.name,
      timeRange: `${timeHm(a.shift.shiftStart)}–${timeHm(a.shift.shiftEnd)}`,
      dateLabel: a.shift.shiftStart.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
      }),
      plannedHours: planned,
      actualHours: actualH,
      maxAllowedHours,
      canCheckIn,
      canMarkNoShow,
      isLockedPayout,
      lateMinutes: a.lateMinutes,
      kind: a.shift.kind,
      checkedInTime: a.checkedInAt ? timeHm(a.checkedInAt) : null,
      checkedInIso: (a.checkedInAt ?? a.shift.shiftStart).toISOString(),
      checkedOutTime: a.checkedOutAt ? timeHm(a.checkedOutAt) : null,
      plannedEndTime: timeHm(a.shift.shiftEnd),
      isDone,
      outcome: a.outcome,
      rating: a.supervisorRating,
      listStatus: cl?.listStatus ?? "NONE",
      note: a.supervisorNote,
      anomalyLabel: anomalies[0]?.label ?? null,
      mode,
      isDirectWorker: a.agencyId === null,
      hourlyRate: rate,
      commissionPct: a.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT,
      hotelWalletBalanceRub: ctx.org.directBalanceRub,
    };

    if (mode === "ARRIVAL") {
      arrivalWithTs.push({ item, startMs: a.shift.shiftStart.getTime() });
    } else if (mode === "CLOSE") {
      closeItems.push(item);
    } else {
      doneItems.push(item);
    }
  }

  const startOfTodayMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  arrivalWithTs.sort((a, b) => {
    const aUpcoming = a.startMs >= startOfTodayMs;
    const bUpcoming = b.startMs >= startOfTodayMs;
    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
    return aUpcoming ? a.startMs - b.startMs : b.startMs - a.startMs;
  });
  const arrivalItems = arrivalWithTs.map((x) => x.item);

  const departments = Array.from(
    new Set(
      [...arrivalItems, ...closeItems, ...doneItems].map((i) => i.departmentName),
    ),
  ).sort((a, b) => a.localeCompare(b, "ru"));

  const defaultStep =
    arrivalItems.length > 0 ? "arrival" : closeItems.length > 0 ? "close" : "done";
  const step = searchParams.step || defaultStep;

  return (
    <CheckinBoardClient
      step={step}
      arrivalItems={arrivalItems}
      closeItems={closeItems}
      doneItems={doneItems}
      departments={departments}
      myDepartment={ctx.membership.department ?? null}
      canSeeBudget={ctx.can("TIMESHEET") || ctx.can("ANALYTICS")}
      confirmedHours={Math.round(confirmedHours * 10) / 10}
      confirmedBudgetLabel={formatRub(Math.round(confirmedBudget))}
    />
  );
}
