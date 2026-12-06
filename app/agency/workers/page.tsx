import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { agencyIdsOf } from "@/lib/domain/access";
import { formatDistanceKm, haversineDistanceKm } from "@/lib/domain/geo";
import { initialsOf } from "@/lib/format";
import {
  AgencyWorkersBoard,
  type AgencyWorkerRow,
  type SelfRegisteredWorkerRow,
} from "./AgencyWorkersBoard";

export const dynamic = "force-dynamic";

export default async function AgencyWorkersPage({
  searchParams,
}: {
  searchParams: {
    ok?: string;
    error?: string;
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

  const [agencyOrg, links, reps, invites, positions, selfRegUsers] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId } }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId, active: true },
      include: { clientOrg: { select: { id: true, name: true, lat: true, lng: true, city: true } } },
    }),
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
    prisma.agencyInvite.findMany({
      where: { agencyId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
    // Самостоятельно зарегистрированные сотрудники на платформе (без активного агентства)
    prisma.user.findMany({
      where: {
        role: "WORKER",
        representations: { none: { status: "ACTIVE" } },
        workerProfile: { isLookingForWork: true },
      },
      include: {
        workerProfile: {
          include: { skills: { include: { position: true } } },
        },
        applications: {
          where: { status: "HIRED" },
          select: { supervisorRating: true },
        },
        reviewsReceived: {
          where: { authorRole: "HR", publishedAt: { not: null } },
          select: { rating: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  // Опорная точка для расчёта «рядом с вашими объектами» — первый отель клиента с координатами
  const anchorHotel = links.find((l) => l.clientOrg.lat !== null && l.clientOrg.lng !== null)?.clientOrg ?? links[0]?.clientOrg ?? null;

  const workers: AgencyWorkerRow[] = reps.map((r) => {
    const w = r.worker;
    const p = w.workerProfile;
    const displayName = w.name || w.email;
    const clearances = w.clearances;
    const blocked = clearances.some((c) => c.sbStatus === "REJECTED" || c.listStatus === "BLACKLIST");
    const isTop = clearances.some((c) => c.listStatus === "TOP");
    const approved = clearances.filter((c) => c.sbStatus === "APPROVED");
    const pending = clearances.some((c) => c.sbStatus === "PENDING");

    const sbState: AgencyWorkerRow["sbState"] = blocked
      ? "BLOCKED"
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
        ? Math.round((scores.reduce((sum, x) => sum + x, 0) / scores.length) * 10) / 10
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
      shiftsCount: w.applications.length,
      avgRating,
      ratingsCount: scores.length,
      noShows,
      lateCount,
      feedback: feedback.slice(0, 10),
    };
  });

  const selfRegistered: SelfRegisteredWorkerRow[] = selfRegUsers
    .map((w) => {
      const p = w.workerProfile;
      const displayName = w.name || w.email;
      const scores = [
        ...w.applications
          .map((a) => a.supervisorRating)
          .filter((x): x is number => typeof x === "number" && x > 0),
        ...w.reviewsReceived.map((r) => r.rating),
      ];
      const avgRating =
        scores.length > 0
          ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10
          : null;

      let distanceKm: number | null = null;
      let distanceLabel: string | null = null;
      if (
        anchorHotel?.lat !== null &&
        anchorHotel?.lat !== undefined &&
        anchorHotel?.lng !== null &&
        anchorHotel?.lng !== undefined &&
        p?.homeLat !== null &&
        p?.homeLat !== undefined &&
        p?.homeLng !== null &&
        p?.homeLng !== undefined
      ) {
        distanceKm = haversineDistanceKm(anchorHotel.lat, anchorHotel.lng, p.homeLat, p.homeLng);
        distanceLabel = formatDistanceKm(distanceKm);
      }

      // 152-ФЗ: до добавления в базу агентства не раскрываем прямой телефон и точный домашний адрес
      const phoneDigits = (w.phone ?? "").replace(/\D/g, "");
      const maskedPhone =
        phoneDigits.length >= 4 ? `+7 *** ***-**-${phoneDigits.slice(-2)}` : null;
      const publicArea = [p?.city, p?.metro ? `м. ${p.metro}` : null].filter(Boolean).join(", ");

      return {
        id: w.id,
        name: displayName,
        initials: initialsOf(displayName),
        phone: maskedPhone,
        city: p?.city ?? null,
        homeAddress: publicArea || null,
        metro: p?.metro ?? null,
        positions: (p?.skills ?? []).map((s) => s.position.name),
        hasMedBook: Boolean(p?.hasMedBook || p?.medBookNumber),
        hasInn: Boolean(p?.inn),
        npdStatus: p?.npdStatus ?? null,
        hasJump: Boolean(p?.jumpContractorId),
        avgRating,
        shiftsCount: w.applications.length,
        distanceKm,
        distanceLabel,
        anchorHotelName: anchorHotel?.name ?? null,
      };
    })
    .sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (a.distanceKm !== null) return -1;
      if (b.distanceKm !== null) return 1;
      return (b.avgRating ?? 0) - (a.avgRating ?? 0);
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
      ? "Сотрудник добавлен в базу агентства, адрес и данные Jump/НПД сохранены."
      : searchParams.ok === "updated"
        ? "Карточка сотрудника обновлена."
        : searchParams.ok === "removed"
          ? "Сотрудник удалён из базы агентства."
          : searchParams.ok === "invited_worker"
            ? "Исполнителю отправлен запрос на добавление в базу — его контакты и документы откроются после согласия в профиле."
            : searchParams.ok === "adopted"
              ? "Самостоятельный сотрудник добавлен в базу вашего агентства — теперь его можно подавать на смены."
              : undefined;
  const bannerError =
    searchParams.error === "missing_fields"
      ? "Укажите ФИО и корректный номер телефона сотрудника."
      : undefined;

  return (
    <AgencyWorkersBoard
      agencyName={agencyOrg?.name || "Агентство"}
      workers={workers}
      selfRegistered={selfRegistered}
      invites={inviteRows}
      positions={positions.map((p) => ({ id: p.id, name: p.name }))}
      bannerOk={bannerOk}
      bannerError={bannerError}
    />
  );
}
