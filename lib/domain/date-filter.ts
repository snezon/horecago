import { Prisma } from "@prisma/client";
import { dayKey } from "@/lib/domain/feed-days";
import { relativeDate } from "@/lib/datetime";
import { cityKeyOf } from "@/lib/domain/city";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Выбранные даты из строки запроса: «2026-09-24,2026-09-26». */
export function parseSelectedDates(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const uniq = new Set(raw.split(",").map((d) => d.trim()).filter((d) => DAY_RE.test(d)));
  return [...uniq].sort();
}

/** Щелчок по дню: не выбран — добавить, выбран — снять. */
export function toggleDate(selected: string[], day: string): string[] {
  const set = new Set(selected);
  if (set.has(day)) set.delete(day);
  else set.add(day);
  return [...set].sort();
}

export interface AvailableDay {
  key: string;
  label: string;
  count: number;
}

/**
 * Дни, в которые смены вообще есть, с их числом.
 *
 * Пустые дни в полосу не кладём: человек выбирает, когда готов работать, и
 * дни без работы ему предлагать незачем — ровно этим и был плох календарь на
 * весь экран.
 */
export function availableDays(
  shifts: { shiftStart: Date }[],
  now: Date = new Date(),
): AvailableDay[] {
  const counts = new Map<string, { count: number; date: Date }>();
  for (const shift of shifts) {
    const key = dayKey(shift.shiftStart);
    const found = counts.get(key);
    if (found) found.count += 1;
    else counts.set(key, { count: 1, date: shift.shiftStart });
  }

  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, { count, date }]) => ({
      key,
      label: relativeDate(date, now),
      count,
    }));
}

export interface ShiftFilter {
  city?: string | null;
  positionId?: number | null;
  payFrom?: number | null;
  payTo?: number | null;
  dates?: string[];
}

/**
 * Условие поиска смен.
 *
 * Город сравниваем по ключу, а не по подстроке: SQLite не приводит кириллицу
 * к нижнему регистру, и «москва» иначе не находила «Москва». Ключи у смен
 * проставляет `scripts/backfill-city-keys.ts` и сама форма смены.
 */
export function shiftWhere(
  filter: ShiftFilter,
  now: Date = new Date(),
): Prisma.ShiftWhereInput {
  const where: Prisma.ShiftWhereInput = {
    status: "OPEN",
    visibility: "PUBLIC",
    // Только будущее: смена с прошедшим началом сгорела.
    shiftStart: { gt: now },
  };

  if (filter.positionId) where.positionId = filter.positionId;

  const payFrom = filter.payFrom ?? null;
  const payTo = filter.payTo ?? null;
  if (payFrom !== null || payTo !== null) {
    where.payment = {
      ...(payFrom !== null ? { gte: payFrom } : {}),
      ...(payTo !== null ? { lte: payTo } : {}),
    };
  }

  const cityKey = cityKeyOf(filter.city);
  if (cityKey) where.cityKey = cityKey;

  const dates = filter.dates ?? [];
  if (dates.length > 0) {
    where.AND = dates.map((day) => day).length
      ? [
          {
            OR: dates.map((day) => {
              const [y, m, d] = day.split("-").map(Number);
              const start = new Date(y!, m! - 1, d!, 0, 0, 0, 0);
              const end = new Date(y!, m! - 1, d! + 1, 0, 0, 0, 0);
              return { shiftStart: { gte: start, lt: end } };
            }),
          },
        ]
      : [];
  }

  return where;
}
