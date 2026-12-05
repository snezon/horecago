import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { shiftLabel } from "@/lib/datetime";
import { plannedHoursOf } from "@/lib/domain/vms";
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

  const [agencyOrg, links, reps, positions] = await Promise.all([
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
      include: { worker: true },
      orderBy: { createdAt: "desc" },
      take: 250,
    }),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
  ]);

  const clientOrgIds = links.map((l) => l.clientOrgId);
  const linkByClient = new Map(links.map((l) => [l.clientOrgId, l]));

  // Берём все опубликованные смены аккредитованных отелей (кроме черновиков REQUESTED)
  // для 3 вкладок: Активные, В процессе, Завершённые
  const shifts = clientOrgIds.length
    ? await prisma.shift.findMany({
        where: {
          orgId: { in: clientOrgIds },
          status: { in: ["OPEN", "CLOSED"] },
        },
        include: {
          org: true,
          position: true,
          department: true,
          grade: true,
          applications: {
            where: { agencyId },
            include: { worker: true },
          },
        },
        orderBy: { shiftStart: "asc" },
        take: 150,
      })
    : [];

  const now = new Date();
  const nowMs = now.getTime();

  const items: AgencyShiftItem[] = shifts.map((s) => {
    const startMs = s.shiftStart.getTime();
    const endMs = s.shiftEnd.getTime();
    const link = s.orgId ? linkByClient.get(s.orgId) : undefined;
    const anyCheckedIn = s.applications.some(
      (a) => a.status === "HIRED" && a.checkedInAt && !a.checkedOutAt,
    );

    let bucket: "active" | "in_progress" | "completed";
    if (endMs <= nowMs) {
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
      hotelName: s.org?.name || "Отель",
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
        workerName: a.worker.name || a.worker.email,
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

  // Сортировка: срочные и ближайшие в Активных, свежие в Завершённых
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

  const bannerOk =
    searchParams.ok === "submitted"
      ? "Кандидат отправлен в отель и поставлен в очередь СБ."
      : searchParams.ok === "shift_created"
        ? "Новая смена создана — теперь вы можете назначить на неё сотрудников."
        : undefined;

  const bannerError = searchParams.error
    ? searchParams.msg
      ? decodeURIComponent(searchParams.msg)
      : "Не удалось выполнить действие — проверьте поля и статус смены."
    : undefined;

  return (
    <AgencyShiftsBoard
      agencyName={agencyOrg?.name || "Агентство"}
      shifts={ordered}
      hotels={links.map((l) => ({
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
      bannerOk={bannerOk}
      bannerError={bannerError}
    />
  );
}
