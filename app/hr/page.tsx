import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, CheckCircle2, Circle, ArrowRight } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { shiftLabel } from "@/lib/datetime";
import { isBurned } from "@/lib/domain/feed-days";
import {
  canAccessDepartment,
  getHotelContext,
  isHotelRequisitesComplete,
} from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";
import { gradeMeta } from "@/lib/domain/grades";
import { ShiftsBoard, type ShiftBoardItem } from "./ShiftsBoard";

export const dynamic = "force-dynamic";

const SHIFTS_LIMIT = 150;

export default async function HRDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");

  const ctx = await getHotelContext(user.id);
  if (!ctx) redirect("/onboarding/hr");

  // Если у сотрудника нет галочки "Смены/Агентства", сразу отправляем в его главный раздел
  if (!ctx.can("SHIFTS") && !ctx.can("AGENCIES")) {
    if (ctx.can("CHECKIN")) redirect("/hr/checkin");
    if (ctx.can("SECURITY")) redirect("/hr/security");
    if (ctx.can("TIMESHEET")) redirect("/hr/timesheet");
    if (ctx.can("ANALYTICS")) redirect("/hr/analytics");
    if (ctx.can("TEAM")) redirect("/hr/settings");
    // Если у пользователя сняты все 7 прав (permissions: "[]"), не показываем доску смен и код отеля
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-16 text-center space-y-3">
        <h1 className="text-2xl font-semibold text-[#111111]">Доступ к разделам не назначен</h1>
        <p className="text-sm text-black/60 leading-relaxed">
          Вы состоите в команде «{ctx.org.name}», но администратор ещё не выдал права на рабочие разделы.
          Попросите владельца или администратора настроить права в разделе «Настройки → Команда».
        </p>
      </div>
    );
  }

  const now = new Date();
  const shiftInclude = {
    position: true,
    department: true,
    grade: true,
    hr: { select: { name: true } },
    applications: {
      select: {
        status: true,
        initiator: true,
        checkedInAt: true,
        checkedOutAt: true,
        supervisorConfirmedAt: true,
        outcome: true,
      },
    },
  } as const;

  // Разделяем актуальные смены (от ближайших вверх) и свежий архив (от последних вниз),
  // чтобы после накопления >150 архивных смен активные смены никогда не вытеснялись.
  const [upcomingShifts, archivedShifts, membersCount, totalShiftsCount] = await Promise.all([
    prisma.shift.findMany({
      where: { orgId: ctx.org.id, shiftEnd: { gt: now } },
      orderBy: { shiftStart: "asc" },
      include: shiftInclude,
      take: SHIFTS_LIMIT,
    }),
    prisma.shift.findMany({
      where: { orgId: ctx.org.id, shiftEnd: { lte: now } },
      orderBy: { shiftStart: "desc" },
      include: shiftInclude,
      take: 60,
    }),
    prisma.membership.count({ where: { orgId: ctx.org.id } }),
    prisma.shift.count({ where: { orgId: ctx.org.id } }),
  ]);
  const shifts = [...upcomingShifts, ...archivedShifts].filter((s) =>
    canAccessDepartment(ctx, s.department?.name ?? null),
  );

  const nowMs = now.getTime();
  const canCreate = ctx.can("SHIFTS");
  const canDispatch = ctx.can("AGENCIES");
  const canCheckin = ctx.can("CHECKIN");

  const boardItems: ShiftBoardItem[] = shifts.map((s) => {
    const startMs = s.shiftStart.getTime();
    const endMs = s.shiftEnd.getTime();
    const pendingCount = s.applications.filter(
      (a) => a.status === "PENDING" && a.initiator !== "HR",
    ).length;
    const invitedCount = s.applications.filter(
      (a) => a.status === "PENDING" && a.initiator === "HR",
    ).length;
    const checkedInCount = s.applications.filter(
      (a) => a.status === "HIRED" && a.checkedInAt && !a.checkedOutAt,
    ).length;
    const completedWorkersCount = s.applications.filter(
      (a) =>
        a.status === "HIRED" &&
        (Boolean(a.checkedOutAt) ||
          Boolean(a.supervisorConfirmedAt) ||
          a.outcome === "SHOWED" ||
          a.outcome === "NO_SHOW"),
    ).length;
    const confirmedWorkersCount = s.applications.filter(
      (a) => a.status === "HIRED" && Boolean(a.supervisorConfirmedAt),
    ).length;

    const hasStarted = startMs <= nowMs;
    const hasEnded = endMs <= nowMs;
    const isDaily = s.kind === "DAILY";
    const hasPeople = s.hiredCount > 0 || checkedInCount > 0;
    const isFilled = s.status === "CLOSED" || s.hiredCount >= s.headcount;
    const allWorkersClosed =
      s.hiredCount > 0 && isFilled && completedWorkersCount >= s.hiredCount;

    let bucket: "recruiting" | "staffed" | "ongoing" | "completed";
    if (
      hasEnded ||
      allWorkersClosed ||
      s.status === "CANCELLED" ||
      (hasStarted && s.status === "REQUESTED") ||
      (hasStarted && !hasPeople && !isDaily)
    ) {
      bucket = "completed";
    } else if ((hasStarted || checkedInCount > 0 || completedWorkersCount > 0) && hasPeople) {
      bucket = "ongoing";
    } else if (isFilled) {
      bucket = "staffed";
    } else {
      bucket = "recruiting";
    }

    const hoursCount = Math.round(
      plannedHoursOf({
        kind: s.kind,
        shiftStart: s.shiftStart,
        shiftEnd: s.shiftEnd,
        workHoursPerDay: s.workHoursPerDay,
      }),
    );

    return {
      id: s.id,
      title: s.title,
      positionName: s.position.name,
      gradeName: gradeMeta(s.requiredGrade)?.label ?? s.grade?.name ?? null,
      departmentName: s.department?.name ?? null,
      creatorName: s.hr?.name ?? null,
      kind: s.kind,
      status: s.status,
      isUrgent: s.isUrgent,
      visibility: s.visibility,
      shiftStartIso: s.shiftStart.toISOString(),
      shiftEndIso: s.shiftEnd.toISOString(),
      whenLabel: shiftLabel(s.shiftStart, s.shiftEnd),
      hoursCount,
      hourlyRate: s.hourlyRate,
      payment: s.payment,
      headcount: s.headcount,
      hiredCount: s.hiredCount,
      pendingCount,
      invitedCount,
      checkedInCount,
      completedWorkersCount,
      confirmedWorkersCount,
      hasStarted,
      bucket,
      isBurned: isBurned(s, now),
    };
  });

  // Сортировка внутри вкладок:
  // - В «Поиске персонала»: запросы супервайзера (REQUESTED) сверху, далее по ближайшему старту
  // - В «Завершённых»: свежие сверху
  const recruitingItems = boardItems
    .filter((i) => i.bucket === "recruiting")
    .sort((a, b) => {
      const aReq = a.status === "REQUESTED" ? 0 : 1;
      const bReq = b.status === "REQUESTED" ? 0 : 1;
      if (aReq !== bReq) return aReq - bReq;
      return new Date(a.shiftStartIso).getTime() - new Date(b.shiftStartIso).getTime();
    });
  const staffedItems = boardItems
    .filter((i) => i.bucket === "staffed")
    .sort(
      (a, b) =>
        new Date(a.shiftStartIso).getTime() - new Date(b.shiftStartIso).getTime(),
    );
  const ongoingItems = boardItems.filter((i) => i.bucket === "ongoing");
  const completedItems = boardItems
    .filter((i) => i.bucket === "completed")
    .sort(
      (a, b) =>
        new Date(b.shiftStartIso).getTime() - new Date(a.shiftStartIso).getTime(),
    );

  const orderedItems = [...recruitingItems, ...staffedItems, ...ongoingItems, ...completedItems];

  const departments = Array.from(
    new Set(
      boardItems
        .map((s) => s.departmentName)
        .filter((d): d is string => Boolean(d)),
    ),
  ).sort((a, b) => a.localeCompare(b, "ru"));

  const requisitesDone = isHotelRequisitesComplete(ctx.org);
  const teamDone = membersCount > 1;
  const shiftDone = totalShiftsCount > 0;
  const showSetupStrip = ctx.can("TEAM") && !(requisitesDone && teamDone && shiftDone);
  const setupSteps = [
    {
      num: 1,
      title: "Заполните реквизиты",
      subtitle: requisitesDone ? `ИНН ${ctx.org.inn}` : "Юр. данные, адрес и контакты",
      done: requisitesDone,
      href: "/hr/settings?tab=requisites",
    },
    {
      num: 2,
      title: "Пригласите команду",
      subtitle: teamDone ? `В команде ${membersCount} чел.` : "HR, супервайзер или СБ",
      done: teamDone,
      href: "/hr/settings?tab=team",
    },
    {
      num: 3,
      title: "Разместите смену",
      subtitle: shiftDone ? `Смен: ${totalShiftsCount}` : "Укажите должность, дату и ставку",
      done: shiftDone,
      href: "/hr/shifts/new",
    },
  ];

  const roleBadge =
    ctx.membership.role === "OWNER"
      ? "Управляющий"
      : canDispatch
        ? "HR отеля"
        : "Супервайзер";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-light text-black/45 mb-1.5">
            {ctx.org.name} · {roleBadge}
            {ctx.membership.department ? ` · ${ctx.membership.department}` : ""}
          </p>
          <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
            Смены
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
            {canDispatch
              ? "Принимайте запросы от супервайзеров, отправляйте их агентствам в 1 клик и контролируйте выход персонала."
              : "Размещайте запросы на персонал для своего подразделения — HR отеля проверит ставку и отправит агентствам."}
          </p>
        </div>

        {canCreate && (
          <Link
            href="/hr/shifts/new"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            {canDispatch ? "Новая смена" : "Запросить смену"}
          </Link>
        )}
      </div>

      {showSetupStrip && (
        <div className="grid sm:grid-cols-3 gap-2.5">
          {setupSteps.map((step) => (
            <Link
              key={step.num}
              href={step.href}
              className={`group rounded-2xl px-4 py-3.5 border transition-colors flex items-center justify-between gap-3 ${
                step.done
                  ? "bg-[#F4F4F5]/75 border-black/[0.06]"
                  : "bg-white border-black/[0.1] hover:border-[#4F46E5]"
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4D7C0F] shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-[#4F46E5] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div
                    className={`text-sm font-medium leading-snug ${
                      step.done ? "text-black/55 line-through decoration-black/25" : "text-[#111111]"
                    }`}
                  >
                    {step.num}. {step.title}
                  </div>
                  <div className="text-xs font-light text-black/50 truncate mt-0.5">
                    {step.subtitle}
                  </div>
                </div>
              </div>
              {!step.done && (
                <ArrowRight className="w-4 h-4 text-black/30 group-hover:text-[#4F46E5] transition-colors shrink-0" />
              )}
            </Link>
          ))}
        </div>
      )}

      <ShiftsBoard
        shifts={orderedItems}
        canCreate={canCreate}
        canDispatch={canDispatch}
        canCheckin={canCheckin}
        departments={departments}
        nowIso={now.toISOString()}
      />
    </div>
  );
}
