import { prisma } from "@/lib/db";
import { shiftLabel } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { parsePermissions } from "@/lib/domain/permissions";

function fmtHm(d: Date): string {
  return d.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  });
}

function fmtDateRu(d: Date): string {
  return d.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Moscow",
  });
}

function mskYmd(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 3_600_000);
  const y = msk.getUTCFullYear();
  const m = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(msk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function daysUntil(target: Date, now: Date): number {
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 86_400_000));
}

/**
 * Удаляет просроченные сессии и старые просроченные magic-ссылки (>7 дней).
 * Вызывается ежедневно в `POST /api/cron/daily-digest`.
 */
export async function cleanupExpiredAuthRecords(now: Date = new Date()): Promise<{
  cleanedSessions: number;
  cleanedMagicLinks: number;
  cleanedMessengerTokens: number;
}> {
  const magicCutoff = new Date(now.getTime() - 7 * 86_400_000);
  const [sessions, magicLinks, messengerTokens] = await Promise.all([
    prisma.session.deleteMany({
      where: { expiresAt: { lt: now } },
    }),
    prisma.magicLink.deleteMany({
      where: { expiresAt: { lt: magicCutoff } },
    }),
    prisma.messengerLinkToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { used: true }] },
    }),
  ]);
  return {
    cleanedSessions: sessions.count,
    cleanedMagicLinks: magicLinks.count,
    cleanedMessengerTokens: messengerTokens.count,
  };
}

/**
 * Запускается каждые 10 минут (`POST /api/cron/shift-alerts`):
 * 1) Напоминание нанятому кандидату за 2–3 часа до начала смены (`SHIFT_REMINDER`)
 * 2) Алерт HR отеля о неукомплектованной смене за 2–12 часов до старта (`SHIFT_UNDERSTAFFED`)
 * 3) Напоминание супервайзеру о незакрытом чекауте >2 часов после окончания (`FORGOT_CHECKOUT`)
 * 4) Email + уведомление супервайзеру / владельцу отеля при наступлении смены: «Отметьте приход персонала» (`CHECKIN_DUE`)
 */
export async function runShiftAlerts(now: Date = new Date()): Promise<{
  remindersSent: number;
  understaffedSent: number;
  forgotCheckoutSent: number;
  checkinDueSent: number;
}> {
  let remindersSent = 0;
  let understaffedSent = 0;
  let forgotCheckoutSent = 0;
  let checkinDueSent = 0;

  // 1. Напоминание кандидату за 90–210 минут до смены
  const remFrom = new Date(now.getTime() + 90 * 60_000);
  const remTo = new Date(now.getTime() + 210 * 60_000);
  const upcomingApps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      shift: {
        status: { in: ["OPEN", "CLOSED"] },
        shiftStart: { gte: remFrom, lte: remTo },
      },
    },
    include: {
      shift: {
        include: {
          position: { select: { name: true } },
          org: { select: { name: true } },
          hr: { include: { hrProfile: { select: { hotelName: true } } } },
        },
      },
    },
  });

  for (const app of upcomingApps) {
    try {
      const shiftUrl = `/shift/${app.shiftId}`;
      const dedupeKey = `SHIFT_REMINDER:${app.workerId}:${app.shiftId}`;
      const already = await prisma.notification.findFirst({
        where: {
          OR: [
            { dedupeKey },
            { userId: app.workerId, kind: "SHIFT_REMINDER", url: shiftUrl },
          ],
        },
        select: { id: true },
      });
      if (already) continue;

      const hotelName = app.shift.org?.name || app.shift.hr.hrProfile?.hotelName || "Отель";
      const res = await notify(app.workerId, {
        kind: "SHIFT_REMINDER",
        title: `⏰ Скоро смена: ${app.shift.title}`,
        body: [
          `Напоминание: через 2–3 часа начинается ваша смена в «${hotelName}» (${app.shift.position.name}).`,
          `Время: ${shiftLabel(app.shift.shiftStart, app.shift.shiftEnd)}`,
          `Адрес: ${app.shift.address}`,
          "Не забудьте паспорт и медкнижку (если требуется). Если задерживаетесь — предупредите заранее.",
        ].join("\n"),
        url: shiftUrl,
        buttonText: "Открыть детали смены",
        skipEmail: true,
        dedupeKey,
      });
      if (res.saved) remindersSent += 1;
    } catch (err) {
      console.error("[cron:shift-alerts] SHIFT_REMINDER failed", {
        applicationId: app.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Неукомплектованные смены за 2–12 часов до старта → HR / Owner отеля
  const underFrom = new Date(now.getTime() + 2 * 3_600_000);
  const underTo = new Date(now.getTime() + 12 * 3_600_000);
  const openShifts = await prisma.shift.findMany({
    where: {
      status: "OPEN",
      orgId: { not: null },
      shiftStart: { gte: underFrom, lte: underTo },
    },
    include: {
      position: { select: { name: true } },
      org: { select: { id: true, name: true } },
    },
    take: 250,
  });

  for (const shift of openShifts) {
    if (!shift.orgId || shift.hiredCount >= shift.headcount) continue;
    try {
      const members = await prisma.membership.findMany({
        where: { orgId: shift.orgId },
        select: { userId: true, role: true, permissions: true },
      });
      const hrTargets = members.filter(
        (m) =>
          m.role === "OWNER" ||
          m.role === "ADMIN" ||
          parsePermissions(m.permissions).includes("AGENCIES"),
      );
      const shiftUrl = `/hr/shifts/${shift.id}`;
      const hoursLeft = Math.max(1, Math.round((shift.shiftStart.getTime() - now.getTime()) / 3_600_000));
      const missing = shift.headcount - shift.hiredCount;

      for (const m of hrTargets) {
        try {
          const dedupeKey = `SHIFT_UNDERSTAFFED:${m.userId}:${shift.id}`;
          const already = await prisma.notification.findFirst({
            where: {
              OR: [
                { dedupeKey },
                { userId: m.userId, kind: "SHIFT_UNDERSTAFFED", url: shiftUrl },
              ],
            },
            select: { id: true },
          });
          if (already) continue;

          const res = await notify(m.userId, {
            kind: "SHIFT_UNDERSTAFFED",
            title: `🔥 Недобор на смену (${shift.hiredCount}/${shift.headcount}): ${shift.title}`,
            body: [
              `До начала смены «${shift.title}» (${shift.position.name}) осталось ~${hoursLeft} ч, не хватает ещё ${missing} чел.`,
              `Когда: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}`,
              "Проверьте новых кандидатов или пригласите исполнителей рядом.",
            ].join("\n"),
            url: shiftUrl,
            buttonText: "Подобрать кандидатов",
            skipEmail: true,
            dedupeKey,
          });
          if (res.saved) understaffedSent += 1;
        } catch (err) {
          console.error("[cron:shift-alerts] SHIFT_UNDERSTAFFED failed", {
            shiftId: shift.id,
            userId: m.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      console.error("[cron:shift-alerts] SHIFT_UNDERSTAFFED shift lookup failed", {
        shiftId: shift.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Незакрытый чекаут (>2 часов после окончания смены, но не старше 36 часов)
  const checkoutOlderThan = new Date(now.getTime() - 2 * 3_600_000);
  const checkoutNewerThan = new Date(now.getTime() - 36 * 3_600_000);
  const unclosedApps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      checkedInAt: { not: null },
      supervisorConfirmedAt: null,
      shift: {
        orgId: { not: null },
        status: { not: "CANCELLED" },
        shiftEnd: { gte: checkoutNewerThan, lte: checkoutOlderThan },
      },
    },
    orderBy: [{ shift: { shiftStart: "asc" } }, { id: "asc" }],
    include: {
      worker: { select: { name: true, email: true } },
      shift: {
        include: {
          department: { select: { name: true } },
          org: { select: { id: true, name: true } },
        },
      },
    },
  });

  // Группируем по отелю + службе, чтобы не слать 10 отдельных сообщений за одну смену
  const unclosedByOrg = new Map<string, typeof unclosedApps>();
  for (const app of unclosedApps) {
    if (!app.shift.orgId) continue;
    const list = unclosedByOrg.get(app.shift.orgId) ?? [];
    list.push(app);
    unclosedByOrg.set(app.shift.orgId, list);
  }

  const dayKey = mskYmd(now);
  for (const [orgId, apps] of Array.from(unclosedByOrg.entries())) {
    try {
      const members = await prisma.membership.findMany({
        where: { orgId },
        select: { userId: true, role: true, permissions: true, department: true },
      });
      const checkinMembers = members.filter(
        (m) =>
          m.role === "OWNER" ||
          m.role === "ADMIN" ||
          m.role === "SUPERVISOR" ||
          parsePermissions(m.permissions).includes("CHECKIN"),
      );
      const hotelName = apps[0]?.shift.org?.name || "Отель";

      for (const m of checkinMembers) {
        try {
          const relevant =
            m.role === "SUPERVISOR" && m.department
              ? apps.filter(
                  (a) =>
                    (a.shift.department?.name ?? "").toLowerCase() ===
                    m.department!.trim().toLowerCase(),
                )
              : apps;
          if (relevant.length === 0) continue;

          const earliestShiftId = relevant[0]!.shiftId;
          const dedupeKey = `FORGOT_CHECKOUT:${m.userId}:${orgId}:${dayKey}:${earliestShiftId}`;
          const sampleWorker = relevant[0]!.worker.name?.trim() || relevant[0]!.worker.email;
          const listLines = relevant
            .slice(0, 5)
            .map(
              (a) =>
                `• ${a.worker.name?.trim() || a.worker.email} — ${a.shift.title} (окончание ${fmtHm(a.shift.shiftEnd)})`,
            );

          const res = await notify(m.userId, {
            kind: "FORGOT_CHECKOUT",
            title: `🔔 Незакрытые смены в чекине (${relevant.length}) — ${hotelName}`,
            body: [
              `Отель «${hotelName}»: смена уже закончилась более 2 часов назад, но выход не закрыт (${sampleWorker}${relevant.length > 1 ? ` и ещё ${relevant.length - 1}` : ""}):`,
              ...listLines,
              "Подтвердите фактические часы в разделе «Чекин», чтобы не было аномалий в табеле.",
            ].join("\n"),
            url: "/hr/checkin?step=close",
            buttonText: "Закрыть смены",
            skipEmail: true,
            dedupeKey,
          });
          if (res.saved) forgotCheckoutSent += 1;
        } catch (err) {
          console.error("[cron:shift-alerts] FORGOT_CHECKOUT notify failed", {
            orgId,
            userId: m.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      console.error("[cron:shift-alerts] FORGOT_CHECKOUT org failed", {
        orgId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 4. Наступает смена принятого персонала → Email-напоминание супервайзеру / создателю отеля отметить приход
  const checkinWindowFrom = new Date(now.getTime() - 90 * 60_000);
  const checkinWindowTo = new Date(now.getTime() + 15 * 60_000);
  const dueArrivalApps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      checkedInAt: null,
      outcome: null,
      supervisorConfirmedAt: null,
      shift: {
        orgId: { not: null },
        status: { in: ["OPEN", "CLOSED"] },
        shiftStart: { gte: checkinWindowFrom, lte: checkinWindowTo },
        shiftEnd: { gt: now },
      },
    },
    include: {
      worker: { select: { name: true, email: true } },
      shift: {
        include: {
          position: { select: { name: true } },
          department: { select: { name: true } },
          org: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: [{ shift: { shiftStart: "asc" } }, { id: "asc" }],
    take: 250,
  });

  const dueByShift = new Map<string, typeof dueArrivalApps>();
  for (const app of dueArrivalApps) {
    if (!app.shift.orgId) continue;
    const list = dueByShift.get(app.shiftId) ?? [];
    list.push(app);
    dueByShift.set(app.shiftId, list);
  }

  for (const [shiftId, shiftApps] of Array.from(dueByShift.entries())) {
    const first = shiftApps[0];
    if (!first || !first.shift.orgId) continue;
    const orgId = first.shift.orgId;
    const shift = first.shift;
    const hotelName = shift.org?.name || "Отель";
    const shiftDept = (shift.department?.name ?? "").trim().toLowerCase();

    try {
      const members = await prisma.membership.findMany({
        where: { orgId },
        select: { userId: true, role: true, permissions: true, department: true },
      });
      const targets = members.filter((m) => {
        if (m.role === "OWNER" || m.role === "ADMIN") return true;
        if (m.role === "SUPERVISOR" || parsePermissions(m.permissions).includes("CHECKIN")) {
          if (m.role === "SUPERVISOR" && m.department?.trim()) {
            return shiftDept === m.department.trim().toLowerCase();
          }
          return true;
        }
        return false;
      });

      const workerLines = shiftApps
        .slice(0, 8)
        .map((a) => `• ${a.worker.name?.trim() || a.worker.email}`);
      if (shiftApps.length > 8) {
        workerLines.push(`• и ещё ${shiftApps.length - 8} чел.`);
      }

      for (const m of targets) {
        try {
          const dedupeKey = `CHECKIN_DUE:${m.userId}:${shiftId}`;
          const res = await notify(m.userId, {
            kind: "CHECKIN_DUE",
            title: `👋 Отметьте приход персонала: ${shift.title} (${fmtHm(shift.shiftStart)})`,
            body: [
              `Отель «${hotelName}»: начинается смена «${shift.title}» (${shift.position.name}), ${shiftLabel(shift.shiftStart, shift.shiftEnd)}.`,
              `Ожидается выход (${shiftApps.length} чел.):`,
              ...workerLines,
              "Пожалуйста, отметьте приход персонала в разделе «Чекин».",
            ].join("\n"),
            url: "/hr/checkin?step=arrival",
            buttonText: "Отметить приход",
            skipEmail: false,
            dedupeKey,
          });
          if (res.saved) checkinDueSent += 1;
        } catch (err) {
          console.error("[cron:shift-alerts] CHECKIN_DUE notify failed", {
            shiftId,
            userId: m.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      console.error("[cron:shift-alerts] CHECKIN_DUE org lookup failed", {
        shiftId,
        orgId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { remindersSent, understaffedSent, forgotCheckoutSent, checkinDueSent };
}

/**
 * Запускается ежедневно в 08:00 МСК (`POST /api/cron/daily-digest`):
 * 1) Утренняя сводка супервайзерам и HR «Кто сегодня выходит на смену» (`MORNING_DIGEST`)
 * 2) Предупреждение работнику и его HR-агентству об истечении медкнижки (ЛМК) за ≤14 дней (`MEDBOOK_EXPIRING`)
 */
export async function runDailyDigest(now: Date = new Date()): Promise<{
  morningDigestsSent: number;
  medBookAlertsSent: number;
}> {
  let morningDigestsSent = 0;
  let medBookAlertsSent = 0;

  // 1. Утренняя сводка «Кто сегодня выходит» (по МСК UTC+3)
  const mskOffsetMs = 3 * 3_600_000;
  const mskNow = new Date(now.getTime() + mskOffsetMs);
  const startOfMskDay = new Date(
    Date.UTC(mskNow.getUTCFullYear(), mskNow.getUTCMonth(), mskNow.getUTCDate()) - mskOffsetMs,
  );
  const endOfMskDay = new Date(startOfMskDay.getTime() + 86_400_000 - 1);
  const todayLabel = fmtDateRu(now);

  const todayApps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      shift: {
        orgId: { not: null },
        status: { not: "CANCELLED" },
        shiftStart: { gte: startOfMskDay, lte: endOfMskDay },
      },
    },
    include: {
      worker: { select: { name: true, email: true } },
      shift: {
        include: {
          position: { select: { name: true } },
          department: { select: { name: true } },
          org: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { shift: { shiftStart: "asc" } },
  });

  const byOrg = new Map<string, typeof todayApps>();
  for (const app of todayApps) {
    if (!app.shift.orgId) continue;
    const arr = byOrg.get(app.shift.orgId) ?? [];
    arr.push(app);
    byOrg.set(app.shift.orgId, arr);
  }

  const dayKey = mskYmd(now);
  for (const [orgId, apps] of Array.from(byOrg.entries())) {
    try {
      const members = await prisma.membership.findMany({
        where: { orgId },
        select: { userId: true, role: true, permissions: true, department: true },
      });
      const targets = members.filter(
        (m) =>
          m.role === "OWNER" ||
          m.role === "ADMIN" ||
          m.role === "SUPERVISOR" ||
          parsePermissions(m.permissions).includes("CHECKIN") ||
          parsePermissions(m.permissions).includes("AGENCIES"),
      );

      for (const m of targets) {
        try {
          const relevant =
            m.role === "SUPERVISOR" && m.department
              ? apps.filter(
                  (a) =>
                    (a.shift.department?.name ?? "").toLowerCase() ===
                    m.department!.trim().toLowerCase(),
                )
              : apps;
          if (relevant.length === 0) continue;

          const hotelName = relevant[0]!.shift.org?.name || "Отель";
          const dedupeKey = `MORNING_DIGEST:${m.userId}:${orgId}:${dayKey}`;
          const scope = m.role === "SUPERVISOR" && m.department ? `${hotelName} · ${m.department}` : hotelName;
          const lines = relevant
            .slice(0, 12)
            .map(
              (a) =>
                `• ${fmtHm(a.shift.shiftStart)}–${fmtHm(a.shift.shiftEnd)} — ${a.worker.name?.trim() || a.worker.email} (${a.shift.position.name})`,
            );
          if (relevant.length > 12) {
            lines.push(`…и ещё ${relevant.length - 12} чел.`);
          }

          const res = await notify(m.userId, {
            kind: "MORNING_DIGEST",
            title: `☀️ Сегодня на смене (${todayLabel}): ${relevant.length} чел. — ${scope}`,
            body: [
              `Ожидаем выход персонала (${scope}):`,
              ...lines,
              "Отмечайте приход в 1 клик в разделе «Чекин».",
            ].join("\n"),
            url: "/hr/checkin?step=arrival",
            buttonText: "Открыть чекин",
            skipEmail: true,
            dedupeKey,
          });
          if (res.saved) morningDigestsSent += 1;
        } catch (err) {
          console.error("[cron:daily-digest] MORNING_DIGEST notify failed", {
            orgId,
            userId: m.userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      console.error("[cron:daily-digest] MORNING_DIGEST org failed", {
        orgId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Истекающие медкнижки (ЛМК) в ближайшие 14 дней → работнику + его активному HR-агентству
  const in14Days = new Date(now.getTime() + 14 * 86_400_000);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 86_400_000);

  const [expiringProfiles, expiringDocs] = await Promise.all([
    prisma.workerProfile.findMany({
      where: {
        medBookExpiresAt: { gte: now, lte: in14Days },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            representations: { where: { status: "ACTIVE" }, select: { agencyId: true } },
          },
        },
      },
    }),
    prisma.document.findMany({
      where: {
        kind: "MED_BOOK",
        expiresAt: { gte: now, lte: in14Days },
      },
      include: {
        worker: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                representations: { where: { status: "ACTIVE" }, select: { agencyId: true } },
              },
            },
          },
        },
      },
    }),
  ]);

  const candidateWorkerIds = Array.from(
    new Set([
      ...expiringProfiles.map((p) => p.user.id),
      ...expiringDocs.map((d) => d.worker.user.id),
    ]),
  );
  // Подтягиваем ВСЕ действующие ЛМК (> in14Days) этих кандидатов, чтобы продлённая медкнижка
  // гарантированно подавляла ложный алерт по старому документу.
  const [freshProfiles, freshDocs] = candidateWorkerIds.length
    ? await Promise.all([
        prisma.workerProfile.findMany({
          where: { userId: { in: candidateWorkerIds }, medBookExpiresAt: { gt: in14Days } },
          select: { userId: true },
        }),
        prisma.document.findMany({
          where: { workerId: { in: candidateWorkerIds }, kind: "MED_BOOK", expiresAt: { gt: in14Days } },
          select: { workerId: true },
        }),
      ])
    : [[], []];
  const renewedWorkerIds = new Set<string>([
    ...freshProfiles.map((p) => p.userId),
    ...freshDocs.map((d) => d.workerId),
  ]);

  const expiringByWorker = new Map<
    string,
    {
      workerId: string;
      workerName: string;
      expiresAt: Date;
      agencyIds: string[];
    }
  >();

  for (const p of expiringProfiles) {
    if (!p.medBookExpiresAt || renewedWorkerIds.has(p.user.id)) continue;
    expiringByWorker.set(p.user.id, {
      workerId: p.user.id,
      workerName: p.user.name?.trim() || "Исполнитель",
      expiresAt: p.medBookExpiresAt,
      agencyIds: p.user.representations.map((r) => r.agencyId),
    });
  }
  for (const d of expiringDocs) {
    if (!d.expiresAt || renewedWorkerIds.has(d.worker.user.id)) continue;
    const prev = expiringByWorker.get(d.worker.user.id);
    if (!prev || d.expiresAt > prev.expiresAt) {
      expiringByWorker.set(d.worker.user.id, {
        workerId: d.worker.user.id,
        workerName: d.worker.user.name?.trim() || "Исполнитель",
        expiresAt: d.expiresAt,
        agencyIds: d.worker.user.representations.map((r) => r.agencyId),
      });
    }
  }

  for (const item of Array.from(expiringByWorker.values())) {
    try {
      const days = daysUntil(item.expiresAt, now);
      const expLabel = fmtDateRu(item.expiresAt);
      const expIso = mskYmd(item.expiresAt);

      // Работнику
      const workerDedupeKey = `MEDBOOK_EXPIRING:worker:${item.workerId}:${expIso}`;
      const workerAlready = await prisma.notification.findFirst({
        where: {
          OR: [
            { dedupeKey: workerDedupeKey },
            {
              userId: item.workerId,
              kind: "MEDBOOK_EXPIRING",
              createdAt: { gte: fourteenDaysAgo },
            },
          ],
        },
        select: { id: true },
      });
      if (!workerAlready) {
        const res = await notify(item.workerId, {
          kind: "MEDBOOK_EXPIRING",
          title: `🩺 Медкнижка истекает через ${days} дн. (${expLabel})`,
          body: [
            `Срок действия вашей медкнижки (ЛМК) заканчивается ${expLabel}.`,
            "Продлите медкнижку заранее и обновите дату/скан в профиле, чтобы не потерять доступ к сменам.",
          ].join("\n"),
          url: "/profile",
          buttonText: "Обновить в профиле",
          dedupeKey: workerDedupeKey,
        });
        if (res.saved) medBookAlertsSent += 1;
      }

      // Активным HR-агентствам этого работника
      if (item.agencyIds.length > 0) {
        const agencyMembers = await prisma.membership.findMany({
          where: { orgId: { in: item.agencyIds } },
          select: { userId: true },
        });
        const uniqueAgencyUsers = Array.from(new Set(agencyMembers.map((m) => m.userId)));
        for (const uid of uniqueAgencyUsers) {
          const agDedupeKey = `MEDBOOK_EXPIRING:agency:${uid}:${item.workerId}:${expIso}`;
          const res = await notify(uid, {
            kind: "MEDBOOK_EXPIRING",
            title: `🩺 Истекает ЛМК у сотрудника: ${item.workerName}`,
            body: [
              `У сотрудника ${item.workerName} медкнижка (ЛМК) истекает ${expLabel} (через ${days} дн.).`,
              "Напомните о продлении и обновите карточку в базе агентства, чтобы смены не сорвались.",
            ].join("\n"),
            url: "/agency/workers",
            buttonText: "Открыть базу сотрудников",
            skipEmail: true,
            dedupeKey: agDedupeKey,
          });
          if (res.saved) medBookAlertsSent += 1;
        }
      }
    } catch (err) {
      console.error("[cron:daily-digest] MEDBOOK_EXPIRING failed", {
        workerId: item.workerId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { morningDigestsSent, medBookAlertsSent };
}
