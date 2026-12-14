import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { shiftLabel } from "@/lib/datetime";
import { plannedHoursOf } from "@/lib/domain/vms";
import { gradeMeta } from "@/lib/domain/grades";
import { netRateForProvider, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import { assessAgencyPayoutRequisites } from "@/lib/domain/agency-requisites";
import { cityKeyOf } from "@/lib/domain/city";
import { AgencyShiftsBoard, type AgencyShiftItem } from "./AgencyShiftsBoard";

export const dynamic = "force-dynamic";

export default async function AgencyShiftsPage({
  searchParams,
}: {
  searchParams: {
    ok?: string;
    error?: string;
    msg?: string;
    count?: string;
    skipped?: string;
    shiftId?: string;
    workerId?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const now = new Date();
  const nowMs = now.getTime();

  const agencyShiftInclude = {
    org: true,
    position: true,
    department: true,
    grade: true,
    applications: {
      where: { agencyId },
      include: { worker: true },
    },
  } as const;

  const [
    agencyOrg,
    links,
    reps,
    positions,
    activeShifts,
    archivedShifts,
  ] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId, active: true },
      include: {
        clientOrg: {
          include: {
            departments: { orderBy: { name: "asc" } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.representation.findMany({
      where: { agencyId, status: "ACTIVE" },
      include: {
        worker: {
          include: {
            workerProfile: {
              select: {
                city: true,
                cityKey: true,
                homeAddress: true,
                hasMedBook: true,
                medBookNumber: true,
                inn: true,
                skills: {
                  include: { position: { select: { id: true, name: true } } },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 250,
    }),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
    // 1) Актуальные и идущие смены (от ближайших вверх — никогда не вытесняются архивом)
    prisma.shift.findMany({
      where: {
        shiftEnd: { gt: now },
        status: { not: "CANCELLED" },
        OR: [
          { status: "OPEN" },
          { applications: { some: { agencyId } } },
        ],
      },
      include: agencyShiftInclude,
      orderBy: { shiftStart: "asc" },
      take: 200,
    }),
    // 2) Свежий архив завершённых или отменённых смен, в которых агентство участвовало
    prisma.shift.findMany({
      where: {
        OR: [{ shiftEnd: { lte: now } }, { status: "CANCELLED" }],
        applications: { some: { agencyId } },
      },
      include: agencyShiftInclude,
      orderBy: { shiftStart: "desc" },
      take: 60,
    }),
  ]);
  const shifts = [...activeShifts, ...archivedShifts];

  const linkByClient = new Map(links.map((l) => [l.clientOrgId, l]));

  // Собираем список всех компаний-заказчиков, у которых есть смены + партнёры по договору
  const companyMap = new Map<
    string,
    { id: string; name: string; isPartner: boolean; departments: { id: string; name: string }[] }
  >();
  for (const l of links) {
    companyMap.set(l.clientOrgId, {
      id: l.clientOrgId,
      name: l.clientOrg.name,
      isPartner: true,
      departments: l.clientOrg.departments.map((d) => ({ id: d.id, name: d.name })),
    });
  }
  for (const s of shifts) {
    if (s.orgId && s.org && !companyMap.has(s.orgId)) {
      companyMap.set(s.orgId, {
        id: s.orgId,
        name: s.org.name,
        isPartner: false,
        departments: [],
      });
    }
  }

  const requisitesStatus = assessAgencyPayoutRequisites(agencyOrg);

  const workerIds = reps.map((r) => r.workerId);
  // Все подтверждённые (HIRED) неотменённые смены сотрудников агентства — чтобы скрывать занятых на пересекающиеся даты
  const hiredBusyApps =
    workerIds.length > 0
      ? await prisma.application.findMany({
          where: {
            workerId: { in: workerIds },
            status: "HIRED",
            shift: {
              status: { not: "CANCELLED" },
              shiftEnd: { gt: now },
            },
          },
          select: {
            workerId: true,
            shiftId: true,
            shift: { select: { shiftStart: true, shiftEnd: true } },
          },
        })
      : [];
  const busyIntervalsByWorker = new Map<
    string,
    Array<{ shiftId: string; startMs: number; endMs: number }>
  >();
  for (const b of hiredBusyApps) {
    const list = busyIntervalsByWorker.get(b.workerId) ?? [];
    list.push({
      shiftId: b.shiftId,
      startMs: b.shift.shiftStart.getTime(),
      endMs: b.shift.shiftEnd.getTime(),
    });
    busyIntervalsByWorker.set(b.workerId, list);
  }

  const workerMetaList = reps.map((r) => {
    const wp = r.worker.workerProfile;
    const skills = wp?.skills ?? [];
    return {
      id: r.workerId,
      name: r.worker.name || r.worker.email,
      phone: r.worker.phone,
      city: wp?.city ?? null,
      cityKey: wp?.cityKey ?? cityKeyOf(wp?.city),
      homeAddress: wp?.homeAddress ?? null,
      hasMedBook: Boolean(wp?.hasMedBook || wp?.medBookNumber),
      hasInn: Boolean(wp?.inn),
      positionIds: skills.map((sk) => sk.position.id),
      positions: skills.map((sk) => sk.position.name),
      busyIntervals: busyIntervalsByWorker.get(r.workerId) ?? [],
    };
  });

  const items: AgencyShiftItem[] = shifts.map((s) => {
    const startMs = s.shiftStart.getTime();
    const endMs = s.shiftEnd.getTime();
    const link = s.orgId ? linkByClient.get(s.orgId) : undefined;
    const anyCheckedIn = s.applications.some(
      (a) => a.status === "HIRED" && a.checkedInAt && !a.checkedOutAt,
    );

    let bucket: "active" | "in_progress" | "completed";
    if (endMs <= nowMs || s.status === "CANCELLED") {
      bucket = "completed";
    } else if (startMs <= nowMs || anyCheckedIn) {
      bucket = "in_progress";
    } else {
      bucket = "active";
    }

    const hoursCount = Math.round(
      plannedHoursOf({
        kind: s.kind,
        shiftStart: s.shiftStart,
        shiftEnd: s.shiftEnd,
        workHoursPerDay: s.workHoursPerDay,
      }),
    );

    const activeAppliedIds = new Set(
      s.applications
        .filter((a) => a.status === "PENDING" || a.status === "HIRED")
        .map((a) => a.workerId),
    );
    const shiftCityKey = s.cityKey ?? s.org?.cityKey ?? cityKeyOf(s.city ?? s.org?.city);
    let matchingWorkersCount = 0;
    for (const w of workerMetaList) {
      if (activeAppliedIds.has(w.id)) continue;
      // Скрываем занятых сотрудников: если на пересекающиеся даты уже есть подтверждённая смена (HIRED)
      const isBusy = w.busyIntervals.some(
        (b) => b.shiftId !== s.id && b.startMs < endMs && startMs < b.endMs,
      );
      if (isBusy) continue;
      const matchesPosition = w.positionIds.includes(s.positionId);
      const matchesCity = Boolean(shiftCityKey && w.cityKey && shiftCityKey === w.cityKey);
      if (matchesPosition || (w.positionIds.length === 0 && matchesCity)) {
        matchingWorkersCount += 1;
      }
    }

    return {
      id: s.id,
      title: s.title,
      hotelId: s.orgId || "",
      hotelName: s.org?.name || "Компания",
      isPartner: Boolean(link),
      address: s.address,
      city: s.city ?? s.org?.city ?? "Москва",
      positionId: s.positionId,
      positionName: s.position.name,
      gradeName: gradeMeta(s.requiredGrade)?.label ?? s.grade?.name ?? null,
      departmentName: s.department?.name ?? null,
      status: s.status,
      isUrgent: s.isUrgent,
      shiftStartIso: s.shiftStart.toISOString(),
      shiftEndIso: s.shiftEnd.toISOString(),
      whenLabel: shiftLabel(s.shiftStart, s.shiftEnd),
      hoursCount,
      hourlyRate: s.hourlyRate ? netRateForProvider(s.hourlyRate, PLATFORM_COMMISSION_PCT) : null,
      payment: netRateForProvider(s.payment, PLATFORM_COMMISSION_PCT),
      headcount: s.headcount,
      hiredCount: s.hiredCount,
      commissionPct: PLATFORM_COMMISSION_PCT,
      paymentDays: link?.paymentDays ?? 14,
      bucket,
      matchingWorkersCount,
      myApplications: s.applications.map((a) => ({
        id: a.id,
        workerId: a.workerId,
        workerName: a.worker.name || "Исполнитель",
        workerPhone: a.worker.phone,
        status: a.status,
        quotedHourlyRate: a.quotedHourlyRate
          ? netRateForProvider(a.quotedHourlyRate, PLATFORM_COMMISSION_PCT)
          : null,
        actualHours:
          typeof a.actualMinutes === "number" && a.actualMinutes > 0
            ? Math.round((a.actualMinutes / 60) * 10) / 10
            : null,
        checkedInAtIso: a.checkedInAt ? a.checkedInAt.toISOString() : null,
        checkedOutAtIso: a.checkedOutAt ? a.checkedOutAt.toISOString() : null,
      })),
    };
  });

  const ordered: AgencyShiftItem[] = [
    ...items
      .filter((i) => i.bucket === "active")
      .sort((a, b) => {
        if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
        return new Date(a.shiftStartIso).getTime() - new Date(b.shiftStartIso).getTime();
      }),
    ...items.filter((i) => i.bucket === "in_progress"),
    ...items
      .filter((i) => i.bucket === "completed")
      .sort(
        (a, b) =>
          new Date(b.shiftStartIso).getTime() - new Date(a.shiftStartIso).getTime(),
      ),
  ];

  const submittedCount = Number(searchParams.count ?? 1);
  const skippedCount = Number(searchParams.skipped ?? 0);

  const bannerOk =
    searchParams.ok === "submitted"
      ? submittedCount > 1
        ? `Предложено сотрудников: ${submittedCount}${skippedCount > 0 ? ` (пропущено: ${skippedCount})` : ""} — заявки отправлены отелю и поставлены в очередь СБ.`
        : "Сотрудник предложен отелю и поставлен в очередь СБ."
      : searchParams.ok === "worker_invited"
        ? submittedCount > 1
          ? `Отправлено запросов на сотрудничество: ${submittedCount} — после согласия в профиле вы сможете подавать этих сотрудников на смены.`
          : "Исполнителю отправлен запрос на сотрудничество — после его согласия в профиле вы сможете подавать его на смены."
        : searchParams.ok === "shift_created"
          ? "Новая смена создана — теперь вы можете назначить на неё сотрудников."
          : undefined;

  const errorMap: Record<string, string> = {
    missing_requisites:
      "Нельзя предложить сотрудника на смену, пока не заполнены реквизиты HR-агентства для автоматических выплат по API Т-Банка (раздел «Настройки»).",
    already_hired: "Этот сотрудник уже утверждён на данную смену.",
    already_applied: "У этого сотрудника уже есть активная заявка на эту смену (напрямую или от другого агентства).",
    busy: "Сотрудник уже занят на другой смене в эти даты и не может быть предложен.",
    blocked: "Служба безопасности отеля не допустила этого кандидата на объект.",
    shift_closed: "Смена уже закрыта, укомплектована или завершилась.",
    not_accredited: "Отель временно приостановил работу с вашим агентством.",
    missing_worker: "Выберите сотрудника из базы или заполните ФИО и телефон.",
    invalid_shift: "Заполните все обязательные поля смены.",
    cooldown: "Сотрудник недавно отозвал согласие на сотрудничество — повторный запрос можно отправить через 7 дней.",
  };
  const bannerError = searchParams.error
    ? searchParams.msg
      ? searchParams.msg
      : errorMap[searchParams.error] || "Не удалось выполнить действие — проверьте поля и статус смены."
    : undefined;

  return (
    <div className="space-y-6">
      <AgencyShiftsBoard
        agencyName={agencyOrg?.name || "Агентство"}
        shifts={ordered}
        hotels={Array.from(companyMap.values())}
        partnerHotels={links.map((l) => ({
          id: l.clientOrgId,
          name: l.clientOrg.name,
          departments: l.clientOrg.departments.map((d) => ({ id: d.id, name: d.name })),
        }))}
        workers={workerMetaList.map((w) => ({
          id: w.id,
          name: w.name,
          phone: w.phone,
          city: w.city,
          homeAddress: w.homeAddress,
          hasMedBook: w.hasMedBook,
          hasInn: w.hasInn,
          positionIds: w.positionIds,
          positions: w.positions,
          busyIntervals: w.busyIntervals,
        }))}
        positions={positions.map((p) => ({ id: p.id, name: p.name }))}
        requisitesStatus={requisitesStatus}
        initialShiftId={searchParams.shiftId}
        preselectWorkerId={searchParams.workerId}
        nowIso={now.toISOString()}
        renderedAt={Date.now()}
        bannerOk={bannerOk}
        bannerError={bannerError}
      />
    </div>
  );
}
