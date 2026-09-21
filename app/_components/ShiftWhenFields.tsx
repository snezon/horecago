"use client";

import { useState } from "react";
import { buildHourlyRange } from "@/lib/domain/shift-time";

const MONTHS = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];

interface Values {
  kind?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  startDate?: string;
  endDate?: string;
  checkInTime?: string;
  workHoursPerDay?: number | null;
}

/**
 * Даты и время разведены по разным полям. Слитый datetime-local позволял
 * завести смену на 36 часов и не заметить этого: карточка печатала только
 * часы, без даты окончания.
 */
export function ShiftWhenFields({ values = {} }: { values?: Values }) {
  const [kind, setKind] = useState(values.kind === "DAILY" ? "DAILY" : "HOURLY");
  const [date, setDate] = useState(values.date ?? "");
  const [startTime, setStartTime] = useState(values.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(values.endTime ?? "17:00");

  const overnight =
    date && startTime && endTime
      ? buildHourlyRange(date, startTime, endTime)
      : null;

  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-4">
      <div className="text-sm font-semibold text-ink-900">Когда</div>
      <input type="hidden" name="kind" value={kind} />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setKind("HOURLY")}
          className={kind === "HOURLY" ? "chip-active" : "chip-default"}
        >
          Почасовая
        </button>
        <button
          type="button"
          onClick={() => setKind("DAILY")}
          className={kind === "DAILY" ? "chip-active" : "chip-default"}
        >
          Сутки с размещением
        </button>
      </div>

      {kind === "DAILY" && (
        <p className="text-xs text-ink-500 -mt-1">
          Вахта — это та же смена с проживанием, только длинная: поставьте
          заезд и выезд с разницей в неделю и больше, и она так и будет
          называться.
        </p>
      )}

      {kind === "HOURLY" ? (
        <>
          <div>
            <label className="label">Дата</label>
            <input
              name="date"
              type="date"
              className="input"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Начало</label>
              <input
                name="startTime"
                type="time"
                className="input"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Окончание</label>
              <input
                name="endTime"
                type="time"
                className="input"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>
          {overnight?.crossesMidnight && (
            <p className="text-xs text-accent-700">
              Смена закончится {overnight.shiftEnd.getDate()}{" "}
              {MONTHS[overnight.shiftEnd.getMonth()]} — это{" "}
              {Math.round(
                (overnight.shiftEnd.getTime() - overnight.shiftStart.getTime()) /
                  3600_000,
              )}{" "}
              ч.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Заезд</label>
              <input name="startDate" type="date" className="input" required defaultValue={values.startDate ?? ""} />
            </div>
            <div>
              <label className="label">Выезд</label>
              <input name="endDate" type="date" className="input" required defaultValue={values.endDate ?? ""} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Время заезда</label>
              <input name="checkInTime" type="time" className="input" required defaultValue={values.checkInTime ?? "14:00"} />
            </div>
            <div>
              <label className="label">Рабочих часов в сутки</label>
              <input
                name="workHoursPerDay"
                type="number"
                min={1}
                max={24}
                className="input"
                placeholder="12"
                defaultValue={values.workHoursPerDay ?? ""}
              />
            </div>
          </div>
          <p className="text-xs text-ink-500">
            Человек живёт на объекте, но работает не круглые сутки. Это число
            соискатель и увидит — по нему он считает свою ставку в час.
          </p>
        </>
      )}
    </div>
  );
}
