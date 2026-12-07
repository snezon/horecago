import { prisma } from "@/lib/db";

export async function loadHotelSecurityQueue(orgId: string) {
  const [clearances, orgApplications] = await Promise.all([
    prisma.workerOrgClearance.findMany({
      where: { orgId },
      include: {
        worker: {
          include: {
            workerProfile: {
              include: { documents: true, skills: { include: { position: true } } },
            },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.application.findMany({
      where: { shift: { orgId } },
      include: {
        agency: true,
        shift: { select: { title: true, shiftStart: true } },
        worker: {
          include: {
            workerProfile: {
              include: { documents: true, skills: { include: { position: true } } },
            },
            representations: { where: { status: "ACTIVE" }, include: { agency: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 400,
    }),
  ]);

  const byWorker = new Map<
    string,
    {
      worker: (typeof clearances)[number]["worker"];
      sbStatus: string;
      sbReason: string | null;
      sbExpiresAt: Date | null;
      listStatus: string;
      gradeNote: string | null;
      agencyNames: string[];
      latestShift: string;
    }
  >();

  for (const c of clearances) {
    byWorker.set(c.workerId, {
      worker: c.worker,
      sbStatus: c.sbStatus,
      sbReason: c.sbReason,
      sbExpiresAt: c.sbExpiresAt,
      listStatus: c.listStatus,
      gradeNote: c.gradeNote,
      agencyNames: c.worker.representations.map((r) => r.agency.name),
      latestShift: "",
    });
  }

  for (const app of orgApplications) {
    const shiftLabel = `${app.shift.title} (${app.shift.shiftStart.toLocaleDateString("ru-RU")})`;
    const existing = byWorker.get(app.workerId);
    if (!existing) {
      // Одностороннее приглашение HR без ответа не ставит работника в очередь СБ (152-ФЗ)
      if (app.initiator === "HR" && app.status !== "HIRED") continue;
      byWorker.set(app.workerId, {
        worker: app.worker,
        sbStatus: "PENDING",
        sbReason: null,
        sbExpiresAt: null,
        listStatus: "NONE",
        gradeNote: null,
        agencyNames: app.agency
          ? [app.agency.name]
          : app.worker.representations.map((r) => r.agency.name),
        latestShift: shiftLabel,
      });
    } else {
      if (!existing.latestShift) existing.latestShift = shiftLabel;
      if (app.agency && !existing.agencyNames.includes(app.agency.name)) {
        existing.agencyNames.push(app.agency.name);
      }
    }
  }

  const allRows = Array.from(byWorker.values());
  const allWorkerIds = allRows.map((r) => r.worker.id);
  const latestChecks = allWorkerIds.length
    ? await prisma.candidateCheck.findMany({
        where: { orgId, workerId: { in: allWorkerIds } },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const checkByWorker = new Map<string, (typeof latestChecks)[number]>();
  for (const ch of latestChecks) {
    if (!checkByWorker.has(ch.workerId)) checkByWorker.set(ch.workerId, ch);
  }

  return { allRows, checkByWorker };
}
