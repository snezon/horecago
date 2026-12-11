import { relativeDate } from "@/lib/datetime";

const SOON_MS = 3 * 3600_000;

/**
 * Сколько дней показываем колонками — ближайшая неделя. Всё, что дальше,
 * живёт в календаре: смены, расписанные на месяцы вперёд, иначе развернули бы
 * ленту в сотню дневных колонок, и ближайшие дни в ней потерялись бы.
 */
export const FEED_HORIZON_DAYS = 7;

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** «2026-10-20» по местному календарю — ключ дня и в ленте, и в календаре. */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysAhead(date: Date, now: Date): number {
  return Math.round(
    (startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000,
  );
}

/**
 * Подпись дня. «Послезавтра» нет в relativeDate, а в ленте оно нужно: третий
 * день — последний, который человек держит в голове словами, а не датой.
 */
export function dayLabel(date: Date, now: Date = new Date()): string {
  return daysAhead(date, now) === 2 ? "Послезавтра" : relativeDate(date, now);
}

export interface DayGroup<T> {
  key: string;
  label: string;
  shifts: T[];
}

/**
 * Режет ленту по календарным дням начала смены. Плоский список не различает
 * смену через час и смену через две недели, хотя для соискателя это разные
 * вещи. Пустые дни не создаём — они только растягивают экран.
 *
 * Идущие многодневные смены (`shiftStart < now`, но ещё не закончились)
 * группируем в «Сегодня», чтобы они не уезжали в колонку «Вчера».
 */
export function groupShiftsByDay<T extends { shiftStart: Date }>(
  shifts: T[],
  now: Date = new Date(),
): DayGroup<T>[] {
  const byDay = new Map<string, { displayDate: Date; shifts: T[] }>();

  for (const shift of shifts) {
    const effectiveDate =
      shift.shiftStart.getTime() < now.getTime() ? now : shift.shiftStart;
    if (daysAhead(effectiveDate, now) >= FEED_HORIZON_DAYS) continue;
    const key = dayKey(effectiveDate);
    const bucket = byDay.get(key);
    if (bucket) bucket.shifts.push(shift);
    else byDay.set(key, { displayDate: effectiveDate, shifts: [shift] });
  }

  const byTime = (a: { shiftStart: Date }, b: { shiftStart: Date }) =>
    a.shiftStart.getTime() - b.shiftStart.getTime();

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, { displayDate, shifts: list }]) => ({
      key,
      label: dayLabel(displayDate, now),
      shifts: [...list].sort(byTime),
    }));
}

/** Смена, до которой осталось меньше трёх часов (или уже идёт для многодневных). */
export function urgency(
  shift: { shiftStart: Date; shiftEnd?: Date; kind?: string | null },
  now: Date = new Date(),
): "SOON" | "ONGOING" | null {
  const left = shift.shiftStart.getTime() - now.getTime();
  if (left <= 0) {
    if (shift.kind === "DAILY" && shift.shiftEnd && shift.shiftEnd.getTime() > now.getTime()) {
      return "ONGOING";
    }
    return "SOON";
  }
  return left <= SOON_MS ? "SOON" : null;
}

/**
 * Истекла ли смена по времени (нельзя показывать в ленте и откликаться):
 * - Почасовая (`HOURLY`): как только `shiftStart <= now`.
 * - Многодневная (`DAILY`): пока идёт период (`shiftEnd > now`), набор открыт;
 *   истекает только после окончания (`shiftEnd <= now`).
 */
export function isShiftExpired(
  shift: { kind?: string | null; shiftStart: Date; shiftEnd: Date },
  now: Date = new Date(),
): boolean {
  if (shift.kind === "DAILY") {
    return shift.shiftEnd.getTime() <= now.getTime();
  }
  return shift.shiftStart.getTime() <= now.getTime();
}

/**
 * Сгоревшая смена — открытая, у которой срок набора уже прошёл (для почасовой —
 * время начала, для многодневной DAILY — время окончания). Набранная смена
 * не сгорает, она закрыта.
 */
export function isBurned(
  shift: { status: string; kind?: string | null; shiftStart: Date; shiftEnd?: Date },
  now: Date = new Date(),
): boolean {
  if (shift.status !== "OPEN") return false;
  if (shift.kind === "DAILY" && shift.shiftEnd) {
    return shift.shiftEnd.getTime() <= now.getTime();
  }
  return shift.shiftStart.getTime() <= now.getTime();
}
