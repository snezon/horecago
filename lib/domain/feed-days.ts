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
  return daysAhead(date, now) === 2 ? "Послезавтра" : relativeDate(date);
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
 */
export function groupShiftsByDay<T extends { shiftStart: Date }>(
  shifts: T[],
  now: Date = new Date(),
): DayGroup<T>[] {
  const byDay = new Map<string, T[]>();

  for (const shift of shifts) {
    if (daysAhead(shift.shiftStart, now) >= FEED_HORIZON_DAYS) continue;
    const key = dayKey(shift.shiftStart);
    const bucket = byDay.get(key);
    if (bucket) bucket.push(shift);
    else byDay.set(key, [shift]);
  }

  const byTime = (a: { shiftStart: Date }, b: { shiftStart: Date }) =>
    a.shiftStart.getTime() - b.shiftStart.getTime();

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => ({
      key,
      label: dayLabel(list[0]!.shiftStart, now),
      shifts: [...list].sort(byTime),
    }));
}

/** Смена, до которой осталось меньше трёх часов. Дальше — обычная. */
export function urgency(
  shift: { shiftStart: Date },
  now: Date = new Date(),
): "SOON" | null {
  const left = shift.shiftStart.getTime() - now.getTime();
  return left <= SOON_MS ? "SOON" : null;
}

/**
 * Сгоревшая смена — открытая, у которой время начала уже прошло. Нанимать
 * некого и некуда, поэтому из ленты она уходит и живёт только в архиве
 * заказчика. Набранная смена не сгорает, она закрыта.
 */
export function isBurned(
  shift: { status: string; shiftStart: Date },
  now: Date = new Date(),
): boolean {
  return shift.status === "OPEN" && shift.shiftStart.getTime() <= now.getTime();
}

export interface MonthCell {
  key: string;
  date: Date;
  inMonth: boolean;
  count: number;
}

/**
 * Сетка месяца для календаря: целые недели с понедельника, чтобы строки не
 * съезжали. Клетки соседних месяцев остаются в сетке серыми — без них неделя
 * разрывается, и глаз теряет столбец дня.
 */
export function buildMonthGrid(
  monthStart: Date,
  countsByDay: Map<string, number>,
): MonthCell[] {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  // getDay(): 0 — воскресенье, а неделя у нас начинается с понедельника.
  const lead = (first.getDay() + 6) % 7;
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - lead);

  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const total = Math.ceil((lead + last.getDate()) / 7) * 7;

  const cells: MonthCell[] = [];
  for (let i = 0; i < total; i += 1) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);
    const key = dayKey(date);
    cells.push({
      key,
      date,
      inMonth: date.getMonth() === first.getMonth(),
      count: countsByDay.get(key) ?? 0,
    });
  }
  return cells;
}
