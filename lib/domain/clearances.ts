import { prisma } from "@/lib/db";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";

/**
 * Единая точка постановки кандидата в очередь СБ отеля при отклике или подаче агентством:
 * - при первом контакте с отелем создаёт WorkerOrgClearance(PENDING),
 * - если ранее СБ вернула на доработку (REVISION), возвращает в PENDING и очищает старую причину,
 * - если статус уже APPROVED или REJECTED (финальный блок), ничего не перезаписывает.
 */
export async function ensurePendingClearance(orgId: string, workerId: string): Promise<void> {
  const existing = await prisma.workerOrgClearance.findUnique({
    where: { orgId_workerId: { orgId, workerId } },
    select: { sbStatus: true },
  });

  if (!existing) {
    await prisma.workerOrgClearance
      .create({
        data: {
          orgId,
          workerId,
          sbStatus: "PENDING",
          listStatus: "NONE",
        },
      })
      .catch(async () => {
        // Гонка параллельного создания — если запись уже появилась с REVISION, обновим её
        await prisma.workerOrgClearance.updateMany({
          where: { orgId, workerId, sbStatus: "REVISION" },
          data: { sbStatus: "PENDING", sbReason: null },
        });
      });
    return;
  }

  if (existing.sbStatus === "REVISION") {
    await prisma.workerOrgClearance.updateMany({
      where: { orgId, workerId, sbStatus: "REVISION" },
      data: { sbStatus: "PENDING", sbReason: null },
    });
  }
}

/**
 * UX-1: После исправления данных или загрузки сканов (агентством или самим работником)
 * автоматически возвращает допуски в статусе `REVISION` обратно в очередь СБ (`PENDING`)
 * для всех отелей, где у кандидата есть открытая/активная заявка (PENDING/HIRED),
 * и уведомляет СБ отеля о повторной проверке.
 */
export async function resubmitRevisionClearances(
  workerId: string,
  agencyId?: string | null,
): Promise<number> {
  const revisions = await prisma.workerOrgClearance.findMany({
    where: { workerId, sbStatus: "REVISION" },
    select: { orgId: true },
  });
  if (revisions.length === 0) return 0;

  const orgIds = revisions.map((r) => r.orgId);
  // Находим отели из этого списка, где кандидат реально подан (для агентств — именно этим агентством)
  const apps = await prisma.application.findMany({
    where: {
      workerId,
      status: { in: ["PENDING", "HIRED"] },
      ...(agencyId ? { agencyId } : {}),
      shift: { orgId: { in: orgIds } },
    },
    select: {
      shift: { select: { orgId: true, title: true } },
    },
  });

  const shiftTitleByOrg = new Map<string, string>();
  for (const a of apps) {
    if (a.shift.orgId && !shiftTitleByOrg.has(a.shift.orgId)) {
      shiftTitleByOrg.set(a.shift.orgId, a.shift.title);
    }
  }
  if (shiftTitleByOrg.size === 0) return 0;

  const targetOrgIds = Array.from(shiftTitleByOrg.keys());
  const updated = await prisma.workerOrgClearance.updateMany({
    where: {
      workerId,
      orgId: { in: targetOrgIds },
      sbStatus: "REVISION",
    },
    data: {
      sbStatus: "PENDING",
      sbReason: null,
    },
  });

  if (updated.count > 0) {
    await Promise.all(
      targetOrgIds.map((orgId) =>
        notifySecurityPending({
          orgId,
          workerId,
          shiftTitle: shiftTitleByOrg.get(orgId) ?? "Повторная проверка после доработки",
        }).catch(() => {}),
      ),
    );
  }
  return updated.count;
}
