import { prisma } from "@/lib/db";
import { shiftLabel } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { parsePermissions } from "@/lib/domain/permissions";

/**
 * Уведомляет сотрудников СБ отеля (право SECURITY) о новом кандидате в очереди проверки,
 * если кандидат ещё не имеет статуса APPROVED и уведомление по нему не уходило за последний час.
 */
export async function notifySecurityPending(params: {
  orgId: string;
  workerId: string;
  shiftTitle: string;
}): Promise<number> {
  const clearance = await prisma.workerOrgClearance.findUnique({
    where: { orgId_workerId: { orgId: params.orgId, workerId: params.workerId } },
    select: { sbStatus: true },
  });
  if (clearance && clearance.sbStatus === "APPROVED") return 0;

  const [worker, org, members] = await Promise.all([
    prisma.user.findUnique({
      where: { id: params.workerId },
      select: { name: true, email: true },
    }),
    prisma.org.findUnique({
      where: { id: params.orgId },
      select: { name: true },
    }),
    prisma.membership.findMany({
      where: { orgId: params.orgId },
      select: { userId: true, role: true, permissions: true },
    }),
  ]);
  if (!worker || !org) return 0;

  // Уведомляем в первую очередь сотрудников с правом SECURITY (и OWNER/ADMIN, если отдельного СБ нет)
  const dedicatedSb = members.filter(
    (m) => m.role !== "OWNER" && m.role !== "ADMIN" && parsePermissions(m.permissions).includes("SECURITY"),
  );
  const targets =
    dedicatedSb.length > 0
      ? dedicatedSb
      : members.filter(
          (m) => m.role === "OWNER" || m.role === "ADMIN" || parsePermissions(m.permissions).includes("SECURITY"),
        );

  if (targets.length === 0) return 0;

  const workerName = worker.name?.trim() || worker.email;
  const hourBucket = Math.floor(Date.now() / 3_600_000);
  const pendingTotal = await prisma.workerOrgClearance.count({
    where: { orgId: params.orgId, sbStatus: "PENDING" },
  });

  let sent = 0;
  for (const m of targets) {
    const res = await notify(m.userId, {
      kind: "SECURITY_PENDING",
      title: `🛡 Новый кандидат на проверку СБ: ${workerName}`,
      body: [
        `Кандидат ${workerName} поступил в очередь СБ отеля «${org.name}» на смену «${params.shiftTitle}».`,
        `Всего на проверке в очереди СБ: ${Math.max(1, pendingTotal)}.`,
      ].join("\n"),
      url: "/hr/security?tab=PENDING",
      buttonText: "Открыть очередь СБ",
      skipEmail: true,
      // Точный ключ по workerId исключает подстрочные коллизии имён («Иван» / «Иванов»)
      dedupeKey: `SECURITY_PENDING:${m.userId}:${params.orgId}:${params.workerId}:${hourBucket}`,
    });
    if (res.saved) sent += 1;
  }

  return sent;
}

/**
 * При отказе или возврате на доработку СБ отеля уведомляет HR-агентство (если кандидат от агентства),
 * чтобы оно либо устранило замечания и подало повторно (REVISION), либо подобрало замену (REJECTED).
 * Самому кандидату уведомление о финальном недопуске НЕ отправляется.
 */
export async function notifySecurityRejectedToAgency(params: {
  orgId: string;
  orgName: string;
  workerId: string;
  decision?: "REVISION" | "REJECTED";
  reason?: string | null;
}): Promise<number> {
  const [worker, orgApps, activeReps] = await Promise.all([
    prisma.user.findUnique({
      where: { id: params.workerId },
      select: { name: true, email: true },
    }),
    prisma.application.findMany({
      where: {
        workerId: params.workerId,
        agencyId: { not: null },
        shift: { orgId: params.orgId },
      },
      select: { agencyId: true },
      distinct: ["agencyId"],
    }),
    prisma.representation.findMany({
      where: { workerId: params.workerId, status: "ACTIVE" },
      select: { agencyId: true },
    }),
  ]);
  if (!worker) return 0;

  // 152-ФЗ и межотельная изоляция: уведомляем только агентства, которые одновременно
  // подавали кандидата в этот отель И имеют с ним ACTIVE-представление (не REVOKED бывшие агентства).
  const activeAgencySet = new Set(activeReps.map((r) => r.agencyId));
  const agencyIds = Array.from(
    new Set(
      orgApps
        .map((a) => a.agencyId)
        .filter((x): x is string => Boolean(x) && activeAgencySet.has(x!)),
    ),
  );
  const isRevision = params.decision === "REVISION";
  const reasonLine = params.reason?.trim() ? `Причина: ${params.reason.trim()}` : null;

  // UX-1: если кандидат — прямой самозанятый (без агентства) и СБ вернула анкету на доработку (REVISION),
  // уведомляем самого исполнителя, чтобы он загрузил/обновил документы в профиле.
  // При финальном отказе REJECTED исполнителя по-прежнему НЕ уведомляем.
  if (agencyIds.length === 0) {
    if (!isRevision) return 0;
    const res = await notify(params.workerId, {
      kind: "SECURITY_REVISION",
      title: `⚠️ Уточните данные для смены в «${params.orgName}»`,
      body: [
        `Отель «${params.orgName}» запросил уточнение или загрузку документов перед допуском на смену.`,
        ...(reasonLine ? [reasonLine] : []),
        "Загрузите недостающие сканы в разделе «Профиль» — после обновления анкета автоматически вернётся на проверку.",
      ].join("\n"),
      url: "/profile",
      buttonText: "Открыть профиль",
    });
    return res.saved ? 1 : 0;
  }

  const members = await prisma.membership.findMany({
    where: { orgId: { in: agencyIds } },
    select: { userId: true },
  });
  const uniqueUsers = Array.from(new Set(members.map((m) => m.userId)));
  const workerName = worker.name?.trim() || worker.email;

  let sent = 0;
  await Promise.all(
    uniqueUsers.map(async (uid) => {
      const res = await notify(uid, {
        kind: isRevision ? "SECURITY_REVISION" : "SECURITY_REJECTED",
        title: isRevision
          ? `⚠️ СБ вернула на доработку: ${workerName}`
          : `⛔ СБ: не допущен — ${workerName}`,
        body: isRevision
          ? [
              `Служба безопасности отеля «${params.orgName}» отклонила кандидата ${workerName} с возможностью повторной подачи.`,
              ...(reasonLine ? [reasonLine] : []),
              "Исправьте данные в карточке сотрудника и подайте кандидатуру повторно.",
            ].join("\n")
          : [
              `Служба безопасности отеля «${params.orgName}» не допустила кандидата ${workerName} (финальный блок на объект).`,
              ...(reasonLine ? [reasonLine] : []),
              "Вы можете оперативно предложить замену на открытые смены отеля.",
            ].join("\n"),
        url: isRevision ? "/agency/workers" : "/agency/shifts",
        buttonText: isRevision ? "Открыть карточку" : "Подобрать замену",
      });
      if (res.saved) sent += 1;
    }),
  );

  return sent;
}

/**
 * Уведомляет HR/Owner отеля (и HR-агентство, если кандидат от агентства)
 * при фиксации невыхода (NO_SHOW) на смену.
 */
export async function notifyNoShowAlert(params: {
  applicationId: string;
  actorUserId: string;
}): Promise<number> {
  const app = await prisma.application.findUnique({
    where: { id: params.applicationId },
    include: {
      worker: { select: { name: true, email: true } },
      agency: { select: { id: true, name: true } },
      shift: {
        include: {
          org: { select: { id: true, name: true } },
          position: { select: { name: true } },
        },
      },
    },
  });
  if (!app || app.outcome !== "NO_SHOW") return 0;

  const workerName = app.worker.name?.trim() || app.worker.email;
  const hotelName = app.shift.org?.name || "Отель";
  const when = shiftLabel(app.shift.shiftStart, app.shift.shiftEnd);

  let sent = 0;

  // 1) HR и владельцу отеля (кроме того, кто сам нажал «Не вышел»)
  if (app.shift.orgId) {
    const members = await prisma.membership.findMany({
      where: { orgId: app.shift.orgId },
      select: { userId: true, role: true, permissions: true },
    });
    const hrTargets = members.filter(
      (m) =>
        m.userId !== params.actorUserId &&
        (m.role === "OWNER" ||
          m.role === "ADMIN" ||
          parsePermissions(m.permissions).includes("AGENCIES") ||
          parsePermissions(m.permissions).includes("TIMESHEET")),
    );
    await Promise.all(
      hrTargets.map(async (m) => {
        const res = await notify(m.userId, {
          kind: "WORKER_NO_SHOW",
          title: `⚠️ Невыход на смену: ${workerName}`,
          body: [
            `Зафиксирован невыход (${workerName}${app.agency ? `, агентство «${app.agency.name}»` : ""}) на смену «${app.shift.title}» (${app.shift.position.name}).`,
            `Когда: ${when}`,
            "Часы обнулены (0 ч) и не попадут в оплату.",
          ].join("\n"),
          url: `/hr/shifts/${app.shiftId}`,
          buttonText: "Открыть смену",
          skipEmail: true,
        });
        if (res.saved) sent += 1;
      }),
    );
  }

  // 2) HR-агентству (если кандидат от агентства)
  if (app.agencyId) {
    const agencyMembers = await prisma.membership.findMany({
      where: { orgId: app.agencyId },
      select: { userId: true },
    });
    await Promise.all(
      agencyMembers.map(async (m) => {
        const res = await notify(m.userId, {
          kind: "WORKER_NO_SHOW",
          title: `⚠️ Невыход кандидата: ${workerName}`,
          body: [
            `Отель «${hotelName}» зафиксировал невыход вашего кандидата ${workerName} на смену «${app.shift.title}» (${app.shift.position.name}).`,
            `Когда: ${when}`,
            "Смена не тарифицируется. Проверьте детали в разделе финансов и смен.",
          ].join("\n"),
          url: "/agency/shifts",
          buttonText: "Открыть смены агентства",
        });
        if (res.saved) sent += 1;
      }),
    );
  }

  return sent;
}
