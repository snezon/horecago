import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { initialsOf } from "@/lib/format";
import {
  AgencyWorkersBoard,
  type AgencyWorkerRow,
  type PendingRepresentationRow,
} from "./AgencyWorkersBoard";

export const dynamic = "force-dynamic";

export default async function AgencyWorkersPage({
  searchParams,
}: {
  searchParams: {
    ok?: string;
    error?: string;
    tab?: string;
    sent?: string;
    failed?: string;
    invalid?: string;
    skipped?: string;
  };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=AGENCY");
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  const [agencyOrg, reps, pendingReps, invites, positions] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.representation.findMany({
      where: { agencyId, status: "ACTIVE" },
      include: {
        worker: {
          include: {
            workerProfile: {
              include: { skills: { include: { position: true } } },
            },
            clearances: {
              include: { org: { select: { name: true } } },
            },
            applications: {
              where: { status: "HIRED" },
              orderBy: { shift: { shiftStart: "desc" } },
              select: {
                id: true,
                outcome: true,
                lateMinutes: true,
                supervisorRating: true,
                supervisorNote: true,
                shift: {
                  select: {
                    title: true,
                    shiftStart: true,
                    org: { select: { name: true } },
                  },
                },
              },
            },
            reviewsReceived: {
              where: { authorRole: "HR", publishedAt: { not: null } },
              orderBy: { createdAt: "desc" },
              select: {
                id: true,
                rating: true,
                text: true,
                createdAt: true,
                shift: {
                  select: {
                    title: true,
                    org: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 250,
    }),
    // Только те сотрудники, которым ЭТО агентство отправило запрос на добавление (ждут подтверждения по 152-ФЗ)
    prisma.representation.findMany({
      where: { agencyId, status: "PENDING" },
      include: {
        worker: {
          select: { id: true, name: true, email: true, phone: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.agencyInvite.findMany({
      where: { agencyId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
  ]);

  const workers: AgencyWorkerRow[] = reps.map((r) => {
    const w = r.worker;
    const p = w.workerProfile;
    const displayName = w.name || w.email;
    const clearances = w.clearances;
    const blocked = clearances.some((c) => c.sbStatus === "REJECTED" || c.listStatus === "BLACKLIST");
    const isTop = clearances.some((c) => c.listStatus === "TOP");
    const approved = clearances.filter((c) => c.sbStatus === "APPROVED");
    const revision = clearances.some((c) => c.sbStatus === "REVISION");
    const pending = clearances.some((c) => c.sbStatus === "PENDING");

    const sbState: AgencyWorkerRow["sbState"] = blocked
      ? "BLOCKED"
      : revision
        ? "REVISION"
        : approved.length > 0
          ? "APPROVED"
          : pending
            ? "PENDING"
            : "NONE";

    const feedback: AgencyWorkerRow["feedback"] = [];
    const scores: number[] = [];

    for (const a of w.applications) {
      if (typeof a.supervisorRating === "number" && a.supervisorRating > 0) {
        scores.push(a.supervisorRating);
        feedback.push({
          id: `app-${a.id}`,
          hotelName: a.shift.org?.name || "Отель",
          shiftTitle: a.shift.title,
          dateLabel: a.shift.shiftStart.toLocaleDateString("ru-RU", {
            day: "numeric",
            month: "short",
          }),
          rating: a.supervisorRating,
          note: a.supervisorNote || null,
        });
      }
    }

    for (const rev of w.reviewsReceived) {
      scores.push(rev.rating);
      feedback.push({
        id: `rev-${rev.id}`,
        hotelName: rev.shift.org?.name || "Отель",
        shiftTitle: rev.shift.title,
        dateLabel: rev.createdAt.toLocaleDateString("ru-RU", {
          day: "numeric",
          month: "short",
        }),
        rating: rev.rating,
        note: rev.text || null,
      });
    }

    const avgRating =
      scores.length > 0
        ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10
        : null;
    const noShows = w.applications.filter((a) => a.outcome === "NO_SHOW").length;
    const lateCount = w.applications.filter((a) => a.lateMinutes > 0).length;

    return {
      id: w.id,
      name: displayName,
      initials: initialsOf(displayName),
      phone: w.phone,
      email: w.email,
      city: p?.city ?? null,
      homeAddress: p?.homeAddress ?? null,
      homeLat: p?.homeLat ?? null,
      homeLng: p?.homeLng ?? null,
      metro: p?.metro ?? null,
      birthDate: p?.birthDate ?? null,
      inn: p?.inn ?? null,
      passportSeries: p?.passportSeries ?? null,
      passportNumber: p?.passportNumber ?? null,
      medBookNumber: p?.medBookNumber ?? null,
      primaryPositionId: p?.skills?.[0]?.positionId ?? null,
      skillIds: (p?.skills ?? []).map((s) => s.positionId),
      positions: (p?.skills ?? []).map((s) => s.position.name),
      hasMedBook: Boolean(p?.hasMedBook || p?.medBookNumber),
      hasInn: Boolean(p?.inn),
      hasPassport: Boolean(p?.passportSeries && p?.passportNumber),
      npdStatus: p?.npdStatus ?? null,
      hasJump: Boolean(p?.jumpContractorId),
      sbState,
      isTop,
      sbHotelsLabel:
        approved.length > 0 ? approved.map((c) => c.org.name).slice(0, 2).join(", ") : null,
      clearances: clearances.map((c) => ({
        orgName: c.org.name,
        sbStatus: c.sbStatus,
        sbReason: c.sbReason ?? null,
        listStatus: c.listStatus,
      })),
      shiftsCount: w.applications.length,
      avgRating,
      ratingsCount: scores.length,
      noShows,
      lateCount,
      feedback: feedback.slice(0, 10),
    };
  });

  const pendingRequests: PendingRepresentationRow[] = pendingReps.map((r) => {
    const displayName = r.worker.name || r.worker.email;
    const digits = (r.worker.phone ?? "").replace(/\D/g, "");
    const maskedPhone =
      digits.length >= 4 ? `+7 *** ***-**-${digits.slice(-2)}` : null;
    return {
      id: r.id,
      workerId: r.workerId,
      name: displayName,
      initials: initialsOf(displayName),
      maskedPhone,
      createdAtLabel: r.createdAt.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
      }),
    };
  });

  const inviteRows = invites.map((inv) => ({
    id: inv.id,
    email: inv.email,
    status: inv.status,
    createdAtLabel: inv.createdAt.toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "short",
    }),
  }));

  const sentCount = Number(searchParams.sent ?? 0);
  const failedCount = Number(searchParams.failed ?? 0);
  const invalidCount = Number(searchParams.invalid ?? 0);
  const skippedCount = Number(searchParams.skipped ?? 0);
  const isInviteBatch =
    searchParams.sent !== undefined ||
    searchParams.failed !== undefined ||
    searchParams.invalid !== undefined;

  const bannerOk = isInviteBatch
    ? `Приглашения обработаны: отправлено ${sentCount}${failedCount > 0 ? `, ошибок отправки: ${failedCount}` : ""}${invalidCount > 0 ? `, некорректных email: ${invalidCount}` : ""}${skippedCount > 0 ? `, сверх лимита пачки: ${skippedCount}` : ""}.`
    : searchParams.ok === "added"
      ? "Сотрудник добавлен в базу агентства."
      : searchParams.ok === "updated"
        ? "Карточка сотрудника обновлена."
        : searchParams.ok === "removed"
          ? "Запись удалена из базы агентства."
          : searchParams.ok === "invited_worker"
            ? "Этот сотрудник уже зарегистрирован в Horeca.tech — ему отправлен запрос на согласие (152-ФЗ). Как только он подтвердит доступ в своём Профиле, карточка сразу перейдёт в «Базу агентства»."
            : searchParams.ok === "reminded"
              ? "Напоминание отправлено сотруднику (на почту, в мессенджер и в личный кабинет Horeca.tech)."
              : undefined;
  const bannerError =
    searchParams.error === "missing_fields"
      ? "Укажите ФИО и корректный номер телефона сотрудника."
      : undefined;

  return (
    <AgencyWorkersBoard
      agencyName={agencyOrg?.name || "Агентство"}
      workers={workers}
      pendingRequests={pendingRequests}
      invites={inviteRows}
      positions={positions.map((p) => ({ id: p.id, name: p.name }))}
      initialTab={searchParams.tab === "invited" ? "invited" : undefined}
      renderedAt={Date.now()}
      bannerOk={bannerOk}
      bannerError={bannerError}
    />
  );
}
