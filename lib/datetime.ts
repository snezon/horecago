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
