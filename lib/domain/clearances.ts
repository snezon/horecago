import { prisma } from "@/lib/db";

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
