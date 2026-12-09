import { prisma } from "@/lib/db";

export type PiiAuditAction = "VIEW_DOCUMENT" | "EXPORT_SB" | "EXPORT_1C" | "WORKER_LOOKUP";

/**
 * Записывает факт доступа к персональным данным в журнал 152-ФЗ (PiiAuditLog).
 * Никогда не бросает исключение наружу, чтобы не ломать основной запрос.
 */
export async function recordPiiAccess(params: {
  actorUserId: string;
  targetWorkerId?: string | null;
  orgId?: string | null;
  action: PiiAuditAction;
  resource: string;
  ip?: string | null;
}): Promise<void> {
  try {
    await prisma.piiAuditLog.create({
      data: {
        actorUserId: params.actorUserId,
        targetWorkerId: params.targetWorkerId ?? null,
        orgId: params.orgId ?? null,
        action: params.action,
        resource: params.resource.slice(0, 240),
        ip: params.ip?.slice(0, 64) ?? null,
      },
    });
  } catch (err) {
    console.error("[audit] Не удалось записать PiiAuditLog:", err);
  }
}
