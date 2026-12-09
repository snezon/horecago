import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { shiftLabel } from "@/lib/datetime";
import { plannedHoursOf } from "@/lib/domain/vms";
import { OnboardingGuide, type GuideStep } from "@/app/_components/OnboardingGuide";
import { AgencyShiftsBoard, type AgencyShiftItem } from "./AgencyShiftsBoard";

export const dynamic = "force-dynamic";

export default async function AgencyShiftsPage({
  searchParams,
}: {
  searchParams: { ok?: string; error?: string; msg?: string };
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
    confirmedFinanceCount,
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
              select: { homeAddress: true, hasMedBook: true, medBookNumber: true, inn: true },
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
    prisma.application.count({
      where: { agencyId, status: "HIRED", supervisorConfirmedAt: { not: null } },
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

    return {
      id: s.id,
      title: s.title,
      hotelId: s.orgId || "",
      hotelName: s.org?.name || "Компания",
      isPartner: Boolean(link),
      address: s.address,
      city: s.city ?? s.org?.city ?? "Москва",
      positionName: s.position.name,
      gradeName: s.grade?.name ?? null,
      departmentName: s.department?.name ?? null,
      status: s.status,
      isUrgent: s.isUrgent,
      shiftStartIso: s.shiftStart.toISOString(),
      shiftEndIso: s.shiftEnd.toISOString(),
      whenLabel: shiftLabel(s.shiftStart, s.shiftEnd),
      hoursCount,
      hourlyRate: s.hourlyRate,
      payment: s.payment,
      headcount: s.headcount,
      hiredCount: s.hiredCount,
      commissionPct: link?.commissionPct ?? 3,
      paymentDays: link?.paymentDays ?? 14,
      bucket,
      myApplications: s.applications.map((a) => ({
        id: a.id,
        workerId: a.workerId,
        workerName: a.worker.name || "Исполнитель",
        workerPhone: a.worker.phone,
        status: a.status,
        quotedHourlyRate: a.quotedHourlyRate,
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

  const hasWorkers = reps.length > 0;
  const hasWorkersWithDocsAndAddress = reps.some(
    (r) =>
      Boolean(r.worker.workerProfile?.homeAddress) &&
      (Boolean(r.worker.workerProfile?.inn) || Boolean(r.worker.workerProfile?.medBookNumber)),
  );
  const hasSubmittedAny = items.some((i) => i.myApplications.length > 0);

  const guideSteps: GuideStep[] = [
    {
      id: "workers",
      title: "Добавьте сотрудников в базу",
      description:
        "Занесите персонал по ИНН через Jump/ФНС или отсканируйте паспорт и медкнижку камерой телефона.",
      done: hasWorkers,
      href: "/agency/workers",
      ctaLabel: "В базу сотрудников",
    },
    {
      id: "address-docs",
      title: "Укажите адреса проживания и ЛМК",
      description:
        "Система сама будет предлагать ближайших сотрудников рядом с объектом заказчика.",
      done: hasWorkersWithDocsAndAddress,
      href: "/agency/workers",
      ctaLabel: "Заполнить карточки",
    },
    {
      id: "submit",
      title: "Подайте кандидата на любую смену",
      description:
        "Вы видите все открытые смены отелей и ресторанов на платформе — нажмите «Подать» напротив подходящей заявки.",
      done: hasSubmittedAny,
    },
    {
      id: "finance",
      title: "Выгрузите УПД для Диадока и выплаты",
      description:
        "После подтверждения часов супервайзером скачайте УПД XML 5.03 и отметьте оплату по заказчику.",
      done: confirmedFinanceCount > 0,
      href: "/agency/finance",
      ctaLabel: "К финансам",
    },
  ];

  const bannerOk =
    searchParams.ok === "submitted"
      ? "Кандидат отправлен заказчику и поставлен в очередь СБ."
      : searchParams.ok === "worker_invited"
        ? "Исполнителю отправлен запрос на сотрудничество — после его согласия в профиле вы сможете подавать его на смены."
        : searchParams.ok === "shift_created"
          ? "Новая смена создана — теперь вы можете назначить на неё сотрудников."
          : undefined;

  const errorMap: Record<string, string> = {
    already_hired: "Этот сотрудник уже утверждён на данную смену.",
    already_applied: "У этого сотрудника уже есть активная заявка на эту смену (напрямую или от другого агентства).",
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
      <OnboardingGuide
        storageKey={`agency-${agencyId}`}
        badge="Гид для HR-агентства"
        title="Как быстро закрывать смены и получать выплаты"
        subtitle="Агентство работает независимо и видит все открытые заявки от отелей и ресторанов на платформе."
        steps={guideSteps}
      />

      <AgencyShiftsBoard
        agencyName={agencyOrg?.name || "Агентство"}
        shifts={ordered}
        hotels={Array.from(companyMap.values())}
        partnerHotels={links.map((l) => ({
          id: l.clientOrgId,
          name: l.clientOrg.name,
          departments: l.clientOrg.departments.map((d) => ({ id: d.id, name: d.name })),
        }))}
        workers={reps.map((r) => ({
          id: r.workerId,
          name: r.worker.name || r.worker.email,
          phone: r.worker.phone,
        }))}
        positions={positions.map((p) => ({ id: p.id, name: p.name }))}
        nowIso={now.toISOString()}
        renderedAt={Date.now()}
        bannerOk={bannerOk}
        bannerError={bannerError}
      />
    </div>
  );
}
