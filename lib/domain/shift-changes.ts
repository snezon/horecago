import { prisma } from "@/lib/db";
import { notify } from "@/lib/domain/notify";
import { formatRub } from "@/lib/datetime";
import { whenSummary } from "@/lib/domain/shift-summary";

export interface ShiftSnapshot {
  title: string;
  shiftStart: Date;
  shiftEnd: Date;
  address: string;
  payment: number;
  kind: string;
  workHoursPerDay: number | null;
}

/**
 * Что изменилось так, что это касается нанятого. Заголовок и описание сюда не
 * входят намеренно: человека трогает только то, что меняет его работу и деньги
 * — когда, где и за сколько.
 */
export function describeShiftChanges(
  before: ShiftSnapshot,
  after: ShiftSnapshot,
): string[] {
  const changes: string[] = [];

  const timeMoved =
    before.shiftStart.getTime() !== after.shiftStart.getTime() ||
    before.shiftEnd.getTime() !== after.shiftEnd.getTime() ||
    before.workHoursPerDay !== after.workHoursPerDay ||
    before.kind !== after.kind;
  if (timeMoved) {
    changes.push(`Время: было ${whenSummary(before)}, стало ${whenSummary(after)}`);
  }
  if (before.address !== after.address) {
    changes.push(`Адрес: было ${before.address}, стало ${after.address}`);
  }
  if (before.payment !== after.payment) {
    changes.push(
      `Оплата: было ${formatRub(before.payment)} ₽, стало ${formatRub(after.payment)} ₽`,
    );
  }

  return changes;
}

/**
 * Пишет нанятым, что смена изменилась. Раньше заказчик мог передвинуть время,
 * и человек не узнавал об этом никак — вплоть до приезда не в тот час.
 */
export async function notifyHiredAboutChanges(
  shiftId: string,
  changes: string[],
): Promise<number> {
  if (changes.length === 0) return 0;

  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: { applications: { where: { status: "HIRED" } } },
  });
  if (!shift) return 0;

  let sent = 0;
  for (const application of shift.applications) {
    const result = await notify(application.workerId, {
      kind: "SHIFT_CHANGED",
      title: `Смена изменилась: ${shift.title}`,
      body: [`Работодатель изменил смену «${shift.title}».`, ...changes].join("\n"),
      url: `/shift/${shift.id}`,
    });
    if (result.saved) sent += 1;
  }
  return sent;
}
