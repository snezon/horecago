import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { shiftLabel } from "@/lib/datetime";
import { isBurned } from "@/lib/domain/feed-days";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";
import { ensureOrgJoinCode } from "@/lib/domain/workspace";
import { OnboardingGuide, type GuideStep, type GuideShareAction } from "@/app/_components/OnboardingGuide";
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
      },
    },
  } as const;

  // Разделяем актуальные смены (от ближайших вверх) и свежий архив (от последних вниз),
  // чтобы после накопления >150 архивных смен активные смены никогда не вытеснялись.
  const [upcomingShifts, archivedShifts, membersCount, joinCode, checkedInAnyCount] =
    await Promise.all([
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
      ensureOrgJoinCode(ctx.org.id),
      prisma.application.count({
        where: {
          shift: { orgId: ctx.org.id },
          OR: [{ checkedInAt: { not: null } }, { supervisorConfirmedAt: { not: null } }],
        },
      }),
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

    let bucket: "open" | "in_progress" | "archive";
    if (endMs <= nowMs || s.status === "CANCELLED") {
      bucket = "archive";
    } else if (startMs <= nowMs || checkedInCount > 0) {
      bucket = "in_progress";
    } else {
      bucket = "open";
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
      gradeName: s.grade?.name ?? null,
      departmentName: s.department?.name ?? null,
      creatorName: s.hr?.name ?? null,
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
      bucket,
      isBurned: isBurned(s, now),
    };
  });

  // Сортировка внутри вкладок:
  // - В «Открытых»: запросы супервайзера (REQUESTED) и срочные сверху, далее по дате
  // - В «Архиве»: свежие сверху
  const openItems = boardItems
    .filter((i) => i.bucket === "open")
    .sort((a, b) => {
      const aReq = a.status === "REQUESTED" ? 0 : 1;
      const bReq = b.status === "REQUESTED" ? 0 : 1;
      if (aReq !== bReq) return aReq - bReq;
      return new Date(a.shiftStartIso).getTime() - new Date(b.shiftStartIso).getTime();
    });
  const inProgressItems = boardItems.filter((i) => i.bucket === "in_progress");
  const archiveItems = boardItems
    .filter((i) => i.bucket === "archive")
    .sort(
      (a, b) =>
        new Date(b.shiftStartIso).getTime() - new Date(a.shiftStartIso).getTime(),
    );

  const orderedItems = [...openItems, ...inProgressItems, ...archiveItems];

  const departments = Array.from(
    new Set(
      boardItems
        .map((s) => s.departmentName)
        .filter((d): d is string => Boolean(d)),
    ),
  ).sort((a, b) => a.localeCompare(b, "ru"));

  const roleBadge =
    ctx.membership.role === "OWNER"
      ? "Управляющий"
      : canDispatch
        ? "HR отеля"
        : "Супервайзер";

  const hasPublishedShifts = shifts.some((s) => s.status === "OPEN" || s.status === "CLOSED");
  const hasAnyRequests = shifts.length > 0;
  const hasHired = shifts.some((s) => s.hiredCount > 0);

  const canTeam = ctx.can("TEAM");
  const guideSteps: GuideStep[] = canDispatch
    ? [
        {
          id: "org-profile",
          title: "Заполните адрес и реквизиты объекта",
          description:
            "Адрес нужен для подбора ближайших сотрудников, а ИНН и КПП — для выгрузки табеля 1С и УПД Диадок.",
          done: Boolean(ctx.org.address && ctx.org.inn),
          ...(canTeam ? { href: "/hr/settings?tab=requisites", ctaLabel: "Реквизиты" } : {}),
        },
        {
          id: "invite-team",
          title: "Пригласите супервайзеров и СБ",
          description:
            "Пригласите коллег по email или ссылке. Агентства регистрируются самостоятельно и сразу увидят ваши смены.",
          done: membersCount > 1,
          ...(canTeam ? { href: "/hr/settings?tab=team", ctaLabel: "Команда" } : {}),
        },
        {
          id: "create-shift",
          title: "Опубликуйте первую смену",
          description:
            "Все независимые HR-агентства и свободные исполнители рядом увидят заявку и начнут подавать кандидатов.",
          done: hasPublishedShifts,
          href: "/hr/shifts/new",
          ctaLabel: "Создать смену",
        },
        {
          id: "checkin-1c",
          title: "Подтвердите выход и выгрузите табель",
          description:
            "Супервайзер отмечает приход/уход в 1 клик, после чего часы автоматически попадают в табель 1С и УПД.",
          done: checkedInAnyCount > 0,
          href: canCheckin ? "/hr/checkin" : "/hr/timesheet",
          ctaLabel: canCheckin ? "К чекину" : "К табелю",
        },
      ]
    : [
        {
          id: "sup-request",
          title: "Создайте запрос на персонал",
          description:
            "Укажите подразделение, должность, дату и количество человек — запрос уйдёт HR на проверку ставки.",
          done: hasAnyRequests,
          href: "/hr/shifts/new",
          ctaLabel: "Запросить смену",
        },
        {
          id: "sup-candidates",
          title: "Дождитесь подтверждения кандидатов",
          description:
            "HR отправит смену агентствам и утвердит проверенных СБ кандидатов — состав появится в таблице и расписании.",
          done: hasHired,
        },
        {
          id: "sup-checkin",
          title: "Отметьте выход и оцените работу",
          description:
            "На чекине нажмите «Пришёл», после смены подтвердите фактические часы и поставьте оценку (1–5).",
          done: checkedInAnyCount > 0,
          href: "/hr/checkin",
          ctaLabel: "Открыть чекин",
        },
      ];

  const shareActions: GuideShareAction[] = canDispatch
    ? [
        {
          label: "Код для команды",
          value: joinCode,
          hint: "Сотрудники вводят этот код при входе или в переключателе организаций",
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <OnboardingGuide
        storageKey={`hr-${ctx.org.id}-${canDispatch ? "hr" : "sup"}`}
        badge={canDispatch ? "Гид для отеля / ресторана" : "Инструкция супервайзера"}
        title={
          canDispatch
            ? "С чего начать работу в Horeca.tech"
            : "Как работать со сменами вашего подразделения"
        }
        subtitle={
          canDispatch
            ? "Четыре шага, чтобы подключить команду, привлечь HR-агентства и автоматизировать табель."
            : "Простой цикл: запросили персонал → получили состав → отметили выход на чекине."
        }
        steps={guideSteps}
        shareActions={shareActions}
      />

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
