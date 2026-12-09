const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function pad(n: number) {
  return n.toString().padStart(2, "0");
}

/** "Сегодня" / "Завтра" / "Чт, 7 мая" */
export function relativeDate(d: Date, now: Date = new Date()): string {
  const today = startOfDay(now);
  const target = startOfDay(d);
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400_000);

  if (diffDays === 0) return "Сегодня";
  if (diffDays === 1) return "Завтра";
  if (diffDays === -1) return "Вчера";
  if (diffDays > 1 && diffDays < 7) {
    return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "8:00–16:00" */
export function timeRange(start: Date, end: Date): string {
  return `${pad(start.getHours())}:${pad(start.getMinutes())}–${pad(end.getHours())}:${pad(end.getMinutes())}`;
}

function sameDay(a: Date, b: Date): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime();
}

/** "8:00" */
function timeOf(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * "Завтра, 8:00–16:00", а для смены через полночь — с датой окончания:
 * "Ср, 23 сен, 09:00 → Чт, 24 сен, 21:00".
 *
 * Без второй даты смена длиной 36 часов выглядела как обычная дневная, и
 * настоящую длину не видел ни заказчик, ни соискатель.
 */
export function shiftLabel(start: Date, end: Date, now: Date = new Date()): string {
  if (sameDay(start, end)) {
    return `${relativeDate(start, now)}, ${timeRange(start, end)}`;
  }
  return `${relativeDate(start, now)}, ${timeOf(start)} → ${relativeDate(end, now)}, ${timeOf(end)}`;
}

/** Для <input type="datetime-local"> — возвращает "YYYY-MM-DDTHH:mm" */
export function toLocalInput(d: Date): string {
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const h = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${y}-${m}-${day}T${h}:${min}`;
}

/** Время для input[type="time"] — "09:00" по местным часам */
export function toTimeInput(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Дата для input[type="date"] — "2027-03-12" по местному календарю */
export function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Форматирует ₽ "4 500" */
export function formatRub(n: number): string {
  return n.toLocaleString("ru-RU");
}

const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Разбирает значение <input type="date"> ("ГГГГ-ММ-ДД") как локальную
 * полночь. По умолчанию `new Date("2027-03-12")` разбирает такую строку как
 * полночь по UTC, а не по локальному времени — в отличие от
 * <input type="datetime-local">, который браузер и `new Date()` уже
 * трактуют как локальное время. Если оставить как есть, срок документа и
 * дата смены (shiftStart) оказываются в разных системах отсчёта, и
 * сравнение по дню плывёт на сутки при отличном от UTC часовом поясе
 * сервера. Возвращает null для пустой строки, неверного формата и
 * несуществующей календарной даты (например, 30 февраля).
 */
export function parseLocalDateInput(value: string): Date | null {
  const match = DATE_INPUT_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export const DAY_NAMES_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

export function startOfWeekMonday(d: Date): Date {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = res.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  res.setDate(res.getDate() + diff);
  return res;
}

const MSK_OFFSET_MS = 3 * 3_600_000;

/** Дата YYYY-MM-DD в часовом поясе Москвы (UTC+3). */
export function mskYmd(d: Date): string {
  const msk = new Date(d.getTime() + MSK_OFFSET_MS);
  const y = msk.getUTCFullYear();
  const m = pad(msk.getUTCMonth() + 1);
  const day = pad(msk.getUTCDate());
  return `${y}-${m}-${day}`;
}

/** Начало суток по МСК (YYYY-MM-DDT00:00:00+03:00) или null при невалидной/несуществующей дате. */
export function parseMskDateStart(ymd: string | null | undefined): Date | null {
  const trimmed = ymd?.trim() ?? "";
  if (!DATE_INPUT_RE.test(trimmed)) return null;
  const d = new Date(`${trimmed}T00:00:00+03:00`);
  if (Number.isNaN(d.getTime()) || mskYmd(d) !== trimmed) return null;
  return d;
}

/** Конец суток по МСК (YYYY-MM-DDT23:59:59.999+03:00) или null при невалидной/несуществующей дате. */
export function parseMskDateEnd(ymd: string | null | undefined): Date | null {
  const trimmed = ymd?.trim() ?? "";
  if (!DATE_INPUT_RE.test(trimmed)) return null;
  const d = new Date(`${trimmed}T23:59:59.999+03:00`);
  if (Number.isNaN(d.getTime()) || mskYmd(d) !== trimmed) return null;
  return d;
}

/** Границы календарного месяца в МСК (`year`, `monthIndex` 0..11). */
export function mskMonthBounds(year: number, monthIndex: number): {
  start: Date;
  end: Date;
  firstYmd: string;
  midEndYmd: string;
  secondStartYmd: string;
  lastYmd: string;
} {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const ym = `${year}-${pad(monthIndex + 1)}`;
  const firstYmd = `${ym}-01`;
  const midEndYmd = `${ym}-15`;
  const secondStartYmd = `${ym}-16`;
  const lastYmd = `${ym}-${pad(lastDay)}`;
  return {
    start: new Date(`${firstYmd}T00:00:00+03:00`),
    end: new Date(`${lastYmd}T23:59:59.999+03:00`),
    firstYmd,
    midEndYmd,
    secondStartYmd,
    lastYmd,
  };
}

export function addDays(d: Date, n: number): Date {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  res.setDate(res.getDate() + n);
  return res;
}

export function ymdKey(d: Date): string {
  return toDateInput(d);
}

export function timeRangeShort(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  return `${pad(s.getHours())}:${pad(s.getMinutes())}–${pad(e.getHours())}:${pad(e.getMinutes())}`;
}
