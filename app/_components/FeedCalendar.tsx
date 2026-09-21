import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buildMonthGrid, dayKey } from "@/lib/domain/feed-days";

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MONTHS = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Календарь смен. Колонки показывают ближайшую неделю, а всё, что дальше,
 * человек находит здесь: видит, в какие дни смены вообще есть, и открывает
 * нужную дату.
 */
export function FeedCalendar({
  month,
  counts,
  selected,
  hrefFor,
}: {
  month: Date;
  counts: Map<string, number>;
  selected: string | null;
  hrefFor: (params: { date?: string; month?: string }) => string;
}) {
  const cells = buildMonthGrid(month, counts);
  const prev = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  const todayKey = dayKey(new Date());

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-3">
        <Link href={hrefFor({ month: monthKey(prev) })} className="btn-ghost !py-1 !px-2" title="Предыдущий месяц">
          <ChevronLeft className="w-4 h-4" />
        </Link>
        <div className="font-semibold text-ink-900">
          {MONTHS[month.getMonth()]} {month.getFullYear()}
        </div>
        <Link href={hrefFor({ month: monthKey(next) })} className="btn-ghost !py-1 !px-2" title="Следующий месяц">
          <ChevronRight className="w-4 h-4" />
        </Link>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-xs text-ink-400 mb-1">
        {WEEKDAYS.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((cell) => {
          const base = "aspect-square rounded-lg flex flex-col items-center justify-center text-sm";
          const isSelected = selected === cell.key;
          const isToday = cell.key === todayKey;

          if (cell.count === 0) {
            return (
              <div
                key={cell.key}
                className={`${base} ${cell.inMonth ? "text-ink-400" : "text-ink-200"} ${isToday ? "ring-1 ring-ink-200" : ""}`}
              >
                {cell.date.getDate()}
              </div>
            );
          }

          return (
            <Link
              key={cell.key}
              href={hrefFor({ date: cell.key, month: monthKey(month) })}
              className={`${base} font-medium transition-colors ${
                isSelected
                  ? "bg-ink-900 text-white"
                  : "bg-accent-50 text-ink-900 hover:bg-accent-100"
              }`}
            >
              <span>{cell.date.getDate()}</span>
              <span className={`text-[10px] ${isSelected ? "text-white/70" : "text-ink-500"}`}>
                {cell.count}
              </span>
            </Link>
          );
        })}
      </div>

      <p className="text-xs text-ink-500 mt-3">
        Подсвечены дни, в которые есть смены. Число под датой — сколько их.
      </p>
    </div>
  );
}
