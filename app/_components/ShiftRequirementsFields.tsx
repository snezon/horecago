"use client";

import { useState } from "react";
import { MetroPicker } from "./MetroPicker";
import { METRO_CITIES } from "@/lib/domain/metro";
import { AUTO_HIRE_WINDOWS } from "@/lib/domain/auto-hire";

const WINDOW_LABELS: Record<number, string> = {
  60: "через 1 час после публикации",
  180: "через 3 часа после публикации",
  720: "через 12 часов после публикации",
};

interface Values {
  city?: string | null;
  metro?: string | null;
  requireMedBook?: boolean;
  requireWorkPermit?: boolean;
  autoHire?: boolean;
  autoHireWindowMin?: number;
}

/**
 * Условия смены и опциональный автоподбор кандидатов.
 * Смена публикуется сразу; селект «Когда подтвердить» показывается только при включённом автоподборе.
 */
export function ShiftRequirementsFields({
  values = {},
  employerCity = "",
}: {
  values?: Values;
  /** Город берётся из профиля заказчика: спрашивать его в каждой смене незачем. */
  employerCity?: string;
}) {
  const [autoHireEnabled, setAutoHireEnabled] = useState(Boolean(values.autoHire));
  const city = (values.city ?? "").trim() || employerCity.trim();
  const hasMetro = METRO_CITIES.some(
    (c) => c.toLowerCase() === city.toLowerCase(),
  );

  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-4">
      <div className="text-sm font-semibold text-ink-900">Кого ищем</div>

      <input type="hidden" name="city" value={city} />
      {city ? (
        <p className="text-sm text-ink-600">
          Город: <b className="text-ink-900">{city}</b>{" "}
          <span className="text-ink-400">— из вашего профиля</span>
        </p>
      ) : (
        <p className="text-sm text-ink-500">
          Город не указан в профиле — подбор по городу работать не будет.
        </p>
      )}

      {hasMetro ? (
        <div>
          <label className="label">Станции метро рядом со сменой</label>
          <MetroPicker
            name="metro"
            defaultValue={values.metro ?? ""}
            city={city}
            hint="Подойдут соискатели, у которых в профиле есть хотя бы одна из этих станций"
          />
        </div>
      ) : (
        // В городе без метро поле бессмысленно, но прежний выбор сохраняем:
        // город могли указать по ошибке и потом поправить.
        <input type="hidden" name="metro" value={values.metro ?? ""} />
      )}

      <label className="flex items-start gap-2.5 text-sm text-ink-700 cursor-pointer">
        <input
          type="checkbox"
          name="requireMedBook"
          value="1"
          defaultChecked={values.requireMedBook ?? false}
          className="accent-ink-900 mt-0.5"
        />
        <span>Нужна действующая медкнижка</span>
      </label>

      <label className="flex items-start gap-2.5 text-sm text-ink-700 cursor-pointer">
        <input
          type="checkbox"
          name="requireWorkPermit"
          value="1"
          defaultChecked={values.requireWorkPermit ?? false}
          className="accent-ink-900 mt-0.5"
        />
        <span>Нужно разрешение на работу в РФ</span>
      </label>

      <div className="border-t border-ink-200/70 pt-4 space-y-3">
        <label className="flex items-start gap-2.5 text-sm text-ink-700 cursor-pointer">
          <input
            type="checkbox"
            name="autoHire"
            value="1"
            checked={autoHireEnabled}
            onChange={(e) => setAutoHireEnabled(e.target.checked)}
            className="accent-ink-900 mt-0.5"
          />
          <span className="font-medium text-ink-900">
            Автоподбор кандидатов (необязательно)
          </span>
        </label>
        <p className="text-xs text-ink-500 leading-relaxed">
          Смена публикуется сразу. Включите эту опцию, только если хотите, чтобы система
          сама подтвердила подходящих кандидатов без вашего ручного выбора (не позже чем за 2 часа до начала смены).
        </p>
        {autoHireEnabled && (
          <div className="sm:max-w-[320px] pt-1">
            <label className="label">Когда автоматически подтвердить отклики</label>
            <select
              name="autoHireWindowMin"
              className="input"
              defaultValue={String(values.autoHireWindowMin ?? 180)}
            >
              {AUTO_HIRE_WINDOWS.map((w) => (
                <option key={w} value={w}>
                  {WINDOW_LABELS[w]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
}
