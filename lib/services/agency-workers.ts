import { prisma } from "@/lib/db";
import { initialsOf } from "@/lib/format";
import type {
  AgencyInviteRow,
  AgencyWorkerRow,
  PendingRepresentationRow,
} from "@/app/agency/workers/types";

export async function loadAgencyWorkersRoster(agencyId: string) {
  const [agencyOrg, linkedHotels, reps, pendingReps, invites, positions] = await Promise.all([
    prisma.org.findUnique({ where: { id: agencyId }, select: { name: true } }),
    prisma.hotelAgencyLink.findMany({
      where: { agencyOrgId: agencyId, active: true },
      select: { clientOrgId: true },
    }),
    prisma.representation.findMany({
      where: { agencyId, status: "ACTIVE" },
      include: {
        worker: {
          include: {
            workerProfile: {
              include: {
                skills: { include: { position: true } },
                documents: {
                  orderBy: { createdAt: "desc" },
                  take: 25,
                  select: { id: true, kind: true, filename: true, url: true, expiresAt: true },
                },
              },
            },
            clearances: {
              include: { org: { select: { name: true } } },
            },
            applications: {
              where: { agencyId },
              orderBy: { shift: { shiftStart: "desc" } },
              take: 50,
              select: {
                id: true,
                status: true,
                outcome: true,
                lateMinutes: true,
                supervisorRating: true,
                supervisorNote: true,
                shift: {
                  select: {
                    orgId: true,
                    title: true,
                    shiftStart: true,
                    org: { select: { name: true } },
                  },
                },
              },
            },
            reviewsReceived: {
              where: {
                authorRole: "HR",
                publishedAt: { not: null },
                shift: { applications: { some: { agencyId } } },
              },
              orderBy: { createdAt: "desc" },
              take: 20,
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
    prisma.representation.findMany({
      where: { agencyId, status: "PENDING" },
      include: {
        worker: { select: { id: true, name: true, phone: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.agencyInvite.findMany({
      where: { agencyId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.position.findMany({ orderBy: { id: "asc" }, select: { id: true, name: true } }),
  ]);

  const linkedOrgIds = new Set(linkedHotels.map((l) => l.clientOrgId));

  const workers: AgencyWorkerRow[] = reps.map((r) => {
    const w = r.worker;
    const p = w.workerProfile;
    const displayName = w.name || "Исполнитель";
    // 152-ФЗ и межотельная изоляция: показываем статусы СБ только по отелям,
    // с которыми у агентства есть договор или куда оно само подавало этого сотрудника.
    const submittedOrgIds = new Set(
      w.applications.map((a) => a.shift.orgId).filter((x): x is string => Boolean(x)),
    );
    const clearances = w.clearances.filter(
      (c) => submittedOrgIds.has(c.orgId) || linkedOrgIds.has(c.orgId),
    );
    const nowMs = Date.now();
    const effectiveClearances = clearances.map((c) => {
      const expired =
        c.sbStatus === "APPROVED" && c.sbExpiresAt !== null && c.sbExpiresAt.getTime() < nowMs;
      return { ...c, sbStatus: expired ? "PENDING" : c.sbStatus };
    });
    const hiredApps = w.applications.filter((a) => a.status === "HIRED");
    const blocked = effectiveClearances.some(
      (c) => c.sbStatus === "REJECTED" || c.listStatus === "BLACKLIST",
    );
    const isTop = effectiveClearances.some((c) => c.listStatus === "TOP");
    const approved = effectiveClearances.filter((c) => c.sbStatus === "APPROVED");
    const revision = effectiveClearances.some((c) => c.sbStatus === "REVISION");
    const pending = effectiveClearances.some((c) => c.sbStatus === "PENDING");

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

    for (const a of hiredApps) {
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

    if (scores.length === 0) {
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
    }

    const avgRating =
      scores.length > 0
        ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10
        : null;
    const noShows = hiredApps.filter((a) => a.outcome === "NO_SHOW").length;
    const lateCount = hiredApps.filter((a) => a.lateMinutes > 0).length;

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
      taxStatus:
        p?.taxStatus === "GPH_TK"
          ? "GPH_TK"
          : p?.taxStatus === "IP"
            ? "IP"
            : p?.taxStatus === "IP_NPD"
              ? "IP_NPD"
              : "NPD",
      npdStatus: p?.npdStatus ?? null,
      hasJump: Boolean(p?.jumpContractorId),
      sbState,
      isTop,
      sbHotelsLabel:
        approved.length > 0 ? approved.map((c) => c.org.name).slice(0, 2).join(", ") : null,
      clearances: effectiveClearances.map((c) => ({
        orgName: c.org.name,
        sbStatus: c.sbStatus,
        // Причину доработки/отказа показываем только если агентство само подавало туда кандидата
        sbReason: submittedOrgIds.has(c.orgId) ? (c.sbReason ?? null) : null,
        listStatus: c.listStatus,
      })),
      shiftsCount: hiredApps.length,
      avgRating,
      ratingsCount: scores.length,
      noShows,
      lateCount,
      feedback: feedback.slice(0, 10),
      documents: (p?.documents ?? []).map((d) => ({
        id: d.id,
        kind: d.kind,
        filename: d.filename,
        url: d.url,
        expiresAtLabel: d.expiresAt
          ? d.expiresAt.toLocaleDateString("ru-RU", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })
          : null,
      })),
    };
  });

  const pendingRequests: PendingRepresentationRow[] = pendingReps.map((r) => {
    // SEC-4: до получения согласия 152-ФЗ маскируем ФИО до «Имя Ф.»
    const rawName = (r.worker.name ?? "").trim();
    const parts = rawName.split(/\s+/).filter(Boolean);
    const maskedName =
      parts.length >= 2
        ? `${parts[0]} ${parts[1][0].toUpperCase()}.`
        : parts[0] || "Исполнитель";
    const digits = (r.worker.phone ?? "").replace(/\D/g, "");
    const maskedPhone = digits.length >= 4 ? `+7 *** ***-**-${digits.slice(-2)}` : null;
    return {
      id: r.id,
      workerId: r.workerId,
      name: maskedName,
      initials: initialsOf(rawName || "Исполнитель"),
      maskedPhone,
      createdAtLabel: r.createdAt.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
      }),
    };
  });

  const inviteRows: AgencyInviteRow[] = invites.map((inv) => ({
    id: inv.id,
    email: inv.email,
    status: inv.status,
    deliveryStatus: inv.deliveryStatus,
    deliveryError: inv.deliveryError ?? null,
    createdAtLabel: inv.createdAt.toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "short",
    }),
  }));

  return {
    agencyName: agencyOrg?.name || "Агентство",
    workers,
    pendingRequests,
    invites: inviteRows,
    positions,
  };
}
