import Link from "next/link";
import { Search, X } from "lucide-react";
import { toggleDate, type AvailableDay } from "@/lib/domain/date-filter";

export interface FilterValues {
  city: string;
  positionId: number | null;
  payFrom: string;
  payTo: string;
  dates: string[];
}

/**
 * Поиск подработки: гео, профессия, вилка оплаты и дни.
 *
 * Обычная форма и обычные ссылки, без скриптов: поиск переживает
 * перезагрузку, его можно переслать ссылкой, и он работает на любом телефоне.
 *
 * Даты — полоса из тех дней, в которые смены вообще есть. Календарь на весь
 * экран здесь был вреден: он занимал страницу и при пустом фильтре показывал
 * гигантскую пустую сетку.
 */
export function ShiftFilters({
  action,
  positions,
  values,
  days,
  hrefForDate,
  resetHref,
}: {
  action: string;
  positions: { id: number; name: string }[];
  values: FilterValues;
  days: AvailableDay[];
  hrefForDate: (dates: string[]) => string;
  resetHref: string;
}) {
  const active =
    Boolean(values.city) ||
    values.positionId !== null ||
    Boolean(values.payFrom) ||
    Boolean(values.payTo) ||
    values.dates.length > 0;

  return (
    <div className="card space-y-4">
      <form action={action} method="get" className="space-y-4">
        <input type="hidden" name="dates" value={values.dates.join(",")} />

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label">Город</label>
            <input
              name="city"
              className="input"
              defaultValue={values.city}
              placeholder="Москва"
              autoComplete="address-level2"
            />
          </div>
          <div>
            <label className="label">Профессия</label>
            <select name="position" className="input" defaultValue={values.positionId ?? ""}>
              <option value="">Любая</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Оплата от, ₽</label>
            <input
              name="from"
              type="number"
              min={0}
              step={100}
              className="input"
              defaultValue={values.payFrom}
              placeholder="3000"
            />
          </div>
          <div>
            <label className="label">до, ₽</label>
            <input
              name="to"
              type="number"
              min={0}
              step={100}
              className="input"
              defaultValue={values.payTo}
              placeholder="10000"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary">
            <Search className="w-4 h-4" /> Найти смены
          </button>
          {active && (
            <Link href={resetHref} className="btn-ghost text-sm">
              <X className="w-4 h-4" /> Сбросить
            </Link>
          )}
        </div>
      </form>

      <div className="border-t border-ink-200/70 pt-4">
        <div className="label mb-2">Когда готовы работать</div>
        {days.length === 0 ? (
          <p className="text-sm text-ink-500">Под этот фильтр смен нет.</p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {days.map((day) => {
              const selected = values.dates.includes(day.key);
              return (
                <Link
                  key={day.key}
                  href={hrefForDate(toggleDate(values.dates, day.key))}
                  className={`shrink-0 rounded-xl border px-3 py-2 text-center transition-colors ${
                    selected
                      ? "bg-ink-900 border-ink-900 text-white"
                      : "bg-white border-ink-200 text-ink-900 hover:border-ink-300"
                  }`}
                >
                  <div className="text-sm font-medium whitespace-nowrap">{day.label}</div>
                  <div className={`text-xs ${selected ? "text-white/70" : "text-ink-500"}`}>
                    {day.count}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
        {values.dates.length > 0 && (
          <p className="text-xs text-ink-500 mt-2">
            Выбрано дней: {values.dates.length}. Нажмите ещё раз, чтобы снять.
          </p>
        )}
      </div>
    </div>
  );
}
