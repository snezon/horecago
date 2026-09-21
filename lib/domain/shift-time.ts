export type ShiftKind = "HOURLY" | "DAILY";

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/** "2026-09-23" + "09:00" → местная дата. Часовой пояс не подмешиваем. */
function at(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min, 0, 0);
}

/**
 * Почасовая смена из одной даты и двух времён.
 *
 * Окончание не позже начала означает переход через полночь — включая ровное
 * совпадение, которое читается как полные сутки. Молчаливый перенос и породил
 * смену на 36 часов, которую никто не заметил, поэтому признак возвращаем
 * наружу: форма обязана сказать об этом словами.
 */
export function buildHourlyRange(
  date: string,
  startTime: string,
  endTime: string,
): { shiftStart: Date; shiftEnd: Date; crossesMidnight: boolean } {
  const shiftStart = at(date, startTime);
  let shiftEnd = at(date, endTime);
  const crossesMidnight = shiftEnd.getTime() <= shiftStart.getTime();
  if (crossesMidnight) shiftEnd = new Date(shiftEnd.getTime() + DAY_MS);
  return { shiftStart, shiftEnd, crossesMidnight };
}

/** Суточная смена: заезд в указанное время, выезд в него же в последний день. */
export function buildDailyRange(
  startDate: string,
  endDate: string,
  checkInTime: string,
): { shiftStart: Date; shiftEnd: Date } {
  return {
    shiftStart: at(startDate, checkInTime),
    shiftEnd: at(endDate, checkInTime),
  };
}

/**
 * Сколько человек реально работает. У почасовой это длина смены, у суточной —
 * отдельное число: на объекте он круглые сутки, а работает часть из них, и
 * одно из другого не выводится.
 */
export function workHours(
  kind: ShiftKind,
  shiftStart: Date,
  shiftEnd: Date,
  workHoursPerDay: number | null,
): number | null {
  if (kind === "DAILY") return workHoursPerDay ?? null;
  return (shiftEnd.getTime() - shiftStart.getTime()) / HOUR_MS;
}

/** Ставка в час. Без часов показывать нечего — это честнее бесконечности. */
export function hourlyRate(payment: number, hours: number | null): number | null {
  if (!hours || hours <= 0) return null;
  return Math.round(payment / hours);
}
