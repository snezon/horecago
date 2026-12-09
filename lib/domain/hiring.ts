import { prisma } from "@/lib/db";

export type HireResult =
  | "HIRED"
  | "NO_SEATS"
  | "ALREADY"
  | "NOT_FOUND"
  | "BLOCKED"
  | "CONFLICT";

/**
 * Единственная точка найма на смену. Обеспечивает, что нельзя нанять больше
 * людей, чем мест, даже если два запроса пришли одновременно (ручной клик
 * плюс авто-найм, две вкладки и т.д.).
 *
 * Проверяет инварианты внутри транзакции:
 * - допуск СБ / Чёрный список отеля (`WorkerOrgClearance`: REJECTED / BLACKLIST → BLOCKED)
 * - отсутствие пересекающихся `HIRED`-смен у работника (CONFLICT)
 * - актуальность смены (если передан `opts.now`)
 * - целостность счётчика `hiredCount` через CAS `updateMany`
 */
function isSqliteLockError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  if (code === "P2034") return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /SQLITE_BUSY|database is locked|write conflict/i.test(msg);
}

export async function hireApplication(
  applicationId: string,
  expectHrId?: string,
  expectOrgId?: string,
  opts?: { now?: Date; disallowInitiator?: string },
): Promise<HireResult> {
  for (let attempt = 0; attempt < 6; attempt++) {
    let res: HireResult | "RETRY";
    try {
      res = await prisma.$transaction(async (tx): Promise<HireResult | "RETRY"> => {
      const application = await tx.application.findUnique({
        where: { id: applicationId },
        include: { shift: true },
      });
      if (!application) return "NOT_FOUND";
      if (expectOrgId) {
        if (application.shift.orgId !== expectOrgId) return "NOT_FOUND";
      } else if (expectHrId && application.shift.hrId !== expectHrId) {
        return "NOT_FOUND";
      }
      if (opts?.disallowInitiator && application.initiator === opts.disallowInitiator) {
        return "NOT_FOUND";
      }
      if (application.status === "HIRED") return "ALREADY";
      if (application.status !== "PENDING") return "NOT_FOUND";

      const shift = application.shift;
      if (opts?.now && shift.shiftEnd.getTime() <= opts.now.getTime()) {
        return "NOT_FOUND";
      }
      if (shift.status !== "OPEN" || shift.hiredCount >= shift.headcount) {
        return "NO_SEATS";
      }

      // Инвариант СБ: заблокированного СБ (REJECTED) или в ЧС (BLACKLIST) нанимать нельзя ни вручную, ни автонаймом
      if (shift.orgId) {
        const clearance = await tx.workerOrgClearance.findUnique({
          where: { orgId_workerId: { orgId: shift.orgId, workerId: application.workerId } },
          select: { sbStatus: true, listStatus: true },
        });
        if (clearance?.listStatus === "BLACKLIST" || clearance?.sbStatus === "REJECTED") {
          return "BLOCKED";
        }
      }

      // Инвариант расписания: запрещаем двойное бронирование одного работника на пересекающиеся смены
      const overlap = await tx.application.findFirst({
        where: {
          workerId: application.workerId,
          status: "HIRED",
          shiftId: { not: shift.id },
          shift: {
            status: { not: "CANCELLED" },
            shiftStart: { lt: shift.shiftEnd },
            shiftEnd: { gt: shift.shiftStart },
          },
        },
        select: { id: true },
      });
      if (overlap) return "CONFLICT";

      const nextCount = shift.hiredCount + 1;
      // Защита от гонки как по hiredCount, так и по headcount (если HR параллельно уменьшил места)
      const claimed = await tx.shift.updateMany({
        where: {
          id: shift.id,
          hiredCount: shift.hiredCount,
          headcount: shift.headcount,
          status: "OPEN",
        },
        data: {
          hiredCount: nextCount,
          status: nextCount >= shift.headcount ? "CLOSED" : "OPEN",
        },
      });
      if (claimed.count === 0) return "RETRY";

      const marked = await tx.application.updateMany({
        where: { id: applicationId, status: "PENDING" },
        data: { status: "HIRED" },
      });
      if (marked.count === 0) {
        await tx.shift.updateMany({
          where: { id: shift.id },
          data: {
            hiredCount: { decrement: 1 },
            ...(shift.hiredCount < shift.headcount ? { status: "OPEN" } : {}),
          },
        });
        return "ALREADY";
      }
      return "HIRED";
      });
    } catch (err) {
      if (isSqliteLockError(err) && attempt < 5) {
        await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 35)));
        continue;
      }
      throw err;
    }

    if (res !== "RETRY") return res;
  }
  return "NO_SEATS";
}

export type SyncStatusResult = "REQUESTED" | "OPEN" | "CLOSED" | "CANCELLED" | "NOT_FOUND";

/**
 * Приводит статус смены в соответствие фактическому числу занятых мест.
 */
export async function syncShiftStatus(shiftId: string): Promise<SyncStatusResult> {
  let shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift) return "NOT_FOUND";
  if (shift.status === "REQUESTED") return "REQUESTED";
  if (shift.status === "CANCELLED") return "CANCELLED";

  for (let attempt = 0; attempt < 5; attempt++) {
    const nextStatus = shift.hiredCount >= shift.headcount ? "CLOSED" : "OPEN";
    if (shift.status === nextStatus) return nextStatus;

    const updated = await prisma.shift.updateMany({
      where: {
        id: shiftId,
        hiredCount: shift.hiredCount,
        headcount: shift.headcount,
        status: { notIn: ["REQUESTED", "CANCELLED"] },
      },
      data: { status: nextStatus },
    });
    if (updated.count > 0) return nextStatus;

    shift = await prisma.shift.findUnique({ where: { id: shiftId } });
    if (!shift) return "NOT_FOUND";
    if (shift.status === "REQUESTED") return "REQUESTED";
    if (shift.status === "CANCELLED") return "CANCELLED";
  }
  return shift.hiredCount >= shift.headcount ? "CLOSED" : "OPEN";
}

export type ReleaseResult = "RELEASED" | "NOT_HIRED" | "NOT_FOUND" | "LOCKED";

/**
 * Снимает найм: место возвращается в смену (через CAS-цикл без lost-update гонки),
 * отклик уходит в отказ. Запрещает снимать уже чекиннутые/подтверждённые/оплаченные смены.
 */
export async function releaseHire(
  applicationId: string,
  expectHrId: string,
  expectOrgId?: string,
): Promise<ReleaseResult> {
  return prisma.$transaction(async (tx) => {
    const application = await tx.application.findUnique({
      where: { id: applicationId },
      include: { shift: true },
    });
    if (!application) return "NOT_FOUND";
    if (expectOrgId) {
      if (application.shift.orgId !== expectOrgId) return "NOT_FOUND";
    } else if (application.shift.hrId !== expectHrId) {
      return "NOT_FOUND";
    }
    if (application.status !== "HIRED") return "NOT_HIRED";
    // Защита от удаления из табеля уже начатых, подтверждённых, в выплате или оплаченных смен
    if (
      application.checkedInAt !== null ||
      application.outcome !== null ||
      application.supervisorConfirmedAt !== null ||
      application.payoutStatus === "PAID" ||
      application.payoutStatus === "PROCESSING"
    ) {
      return "LOCKED";
    }

    const taken = await tx.application.updateMany({
      where: { id: applicationId, status: "HIRED" },
      data: { status: "REJECTED" },
    });
    if (taken.count === 0) return "NOT_HIRED";

    // CAS-цикл обновления счётчика hiredCount (при исчерпании попыток откатываем транзакцию целиком)
    let decremented = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const freshShift = await tx.shift.findUnique({
        where: { id: application.shiftId },
        select: { hiredCount: true, headcount: true, status: true },
      });
      if (!freshShift) {
        decremented = true;
        break;
      }
      const nextCount = Math.max(0, freshShift.hiredCount - 1);
      const shouldReopen =
        freshShift.status === "CLOSED" && nextCount < freshShift.headcount;
      const updated = await tx.shift.updateMany({
        where: {
          id: application.shiftId,
          hiredCount: freshShift.hiredCount,
          status: freshShift.status,
        },
        data: {
          hiredCount: nextCount,
          ...(shouldReopen ? { status: "OPEN" } : {}),
        },
      });
      if (updated.count > 0) {
        decremented = true;
        break;
      }
    }
    if (!decremented) {
      throw new Error("RELEASE_HIRE_CAS_CONFLICT");
    }

    return "RELEASED";
  });
}
