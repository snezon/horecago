import { shiftLabel, formatRub } from "@/lib/datetime";
import { workHours, hourlyRate, type ShiftKind } from "@/lib/domain/shift-time";
import { plural } from "@/lib/domain/seats";

/**
 * С какой длины суточная смена называется вахтой. Отдельной сущностью вахта
 * не стала намеренно: это та же смена с проживанием, только длинная, и вся
 * механика — занятость, оплата за сутки, найм — работает для неё как есть.
 * Не хватало ровно слова.
 */
export const ROTATION_MIN_DAYS = 7;

interface ShiftTimes {
  kind: string;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
}

function kindOf(kind: string): ShiftKind {
  return kind === "DAILY" ? "DAILY" : "HOURLY";
}

/** Сколько суток длится суточная смена. Минимум одни. */
function daysOf(shift: ShiftTimes): number {
  const ms = shift.shiftEnd.getTime() - shift.shiftStart.getTime();
  return Math.max(1, Math.round(ms / 86_400_000));
}

/**
 * «Когда» словами. Соискатель принимает решение по числу рабочих часов, а не
 * по границам смены: за 8 и за 12 часов ставка разная.
 */
export function whenSummary(shift: ShiftTimes): string {
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);
  const hours = workHours(kindOf(shift.kind), shift.shiftStart, shift.shiftEnd, shift.workHoursPerDay);

  if (kindOf(shift.kind) === "DAILY") {
    const tail = hours ? ` · работа ${hours} ч в сутки` : "";
    const days = daysOf(shift);
    if (days >= ROTATION_MIN_DAYS) {
      return `${when} · Вахта: ${days} ${plural(days, "день", "дня", "дней")} с проживанием${tail}`;
    }
    return `${when} · сутки с размещением${tail}`;
  }
  return hours ? `${when} · ${hours} часов` : when;
}

/** Оплата словами: у почасовой за смену, у суточной за сутки плюс итог. */
export function paymentSummary(shift: ShiftTimes & { payment: number }): string {
  const hours = workHours(kindOf(shift.kind), shift.shiftStart, shift.shiftEnd, shift.workHoursPerDay);
  const rate = hourlyRate(shift.payment, hours);
  const perHour = rate ? ` · ≈${formatRub(rate)} ₽/ч` : "";

  if (kindOf(shift.kind) === "DAILY") {
    const days = daysOf(shift);
    const total = shift.payment * days;
    return `${formatRub(shift.payment)} ₽ за сутки · всего ${formatRub(total)} ₽${perHour}`;
  }
  return `${formatRub(shift.payment)} ₽ за смену${perHour}`;
}
