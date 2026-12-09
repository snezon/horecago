import { prisma } from "@/lib/db";
import { overlaps } from "@/lib/domain/availability";

export interface Commitment {
  shiftId: string;
  title: string;
  positionName: string;
  shiftStart: Date;
  shiftEnd: Date;
}

/**
 * На какие будущие смены человек уже нанят.
 *
 * Заказчику это нужно до найма: занятость соискателя не видна нигде, а именно
 * она чаще всего и оборачивается невыходом — человек согласился на две смены
 * подряд в разных концах города.
 *
 * Прошедшие смены не считаем: занятость — про то, что впереди.
 */
export async function commitmentsFor(
  workerIds: string[],
  from: Date = new Date(),
  exceptShiftId?: string,
): Promise<Map<string, Commitment[]>> {
  const result = new Map<string, Commitment[]>();
  if (workerIds.length === 0) return result;
  for (const id of workerIds) result.set(id, []);

  const rows = await prisma.application.findMany({
    where: {
      workerId: { in: workerIds },
      status: "HIRED",
      shift: {
        ...(exceptShiftId ? { id: { not: exceptShiftId } } : {}),
        status: { not: "CANCELLED" },
        shiftEnd: { gt: from },
      },
    },
    include: { shift: { include: { position: true } } },
  });

  for (const row of rows) {
    result.get(row.workerId)!.push({
      shiftId: row.shiftId,
      title: row.shift.title,
      positionName: row.shift.position.name,
      shiftStart: row.shift.shiftStart,
      shiftEnd: row.shift.shiftEnd,
    });
  }

  for (const list of result.values()) {
    list.sort((a, b) => a.shiftStart.getTime() - b.shiftStart.getTime());
  }
  return result;
}

/** Пересекается ли хоть одна занятость с окном смены. */
export function clashesWith(
  commitments: Commitment[],
  start: Date,
  end: Date,
): boolean {
  return commitments.some((c) => overlaps(c.shiftStart, c.shiftEnd, start, end));
}
