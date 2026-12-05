import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { shiftLabel } from "@/lib/datetime";
import { isBurned } from "@/lib/domain/feed-days";
import { getHotelContext } from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";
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
  }

  const shifts = await prisma.shift.findMany({
    where: {
      OR: [{ orgId: ctx.org.id }, { hrId: user.id }],
    },
    orderBy: { shiftStart: "asc" },
    include: {
      position: true,
      department: true,
      grade: true,
      hr: { select: { name: true } },
      applications: {
        select: {
          status: true,
          checkedInAt: true,
          checkedOutAt: true,
        },
      },
    },
    take: SHIFTS_LIMIT,
  });

  const now = new Date();
  const nowMs = now.getTime();
  const canCreate = ctx.can("SHIFTS");
  const canDispatch = ctx.can("AGENCIES");
  const canCheckin = ctx.can("CHECKIN");

  const boardItems: ShiftBoardItem[] = shifts.map((s) => {
    const startMs = s.shiftStart.getTime();
    const endMs = s.shiftEnd.getTime();
    const pendingCount = s.applications.filter((a) => a.status === "PENDING").length;
    const checkedInCount = s.applications.filter(
      (a) => a.status === "HIRED" && a.checkedInAt && !a.checkedOutAt,
    ).length;

    let bucket: "open" | "in_progress" | "archive";
    if (endMs <= nowMs) {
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
