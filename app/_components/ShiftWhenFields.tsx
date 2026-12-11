"use client";

import { useEffect, useRef, useState } from "react";
import { buildHourlyRange } from "@/lib/domain/shift-time";

const MONTHS = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];

function formatLocalYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseLocalDateTime(dateStr: string, timeStr: string): Date | null {
  if (!dateStr || !timeStr) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const [h, min] = timeStr.split(":").map(Number);
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(m) ||
    !Number.isFinite(d) ||
    !Number.isFinite(h) ||
    !Number.isFinite(min)
  ) {
    return null;
  }
  return new Date(y, m - 1, d, h, min, 0, 0);
}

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

function calcHourlyDuration(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if (
    !Number.isFinite(sh) ||
    !Number.isFinite(sm) ||
    !Number.isFinite(eh) ||
    !Number.isFinite(em)
  ) {
    return 0;
  }
  let diffMin = eh * 60 + em - (sh * 60 + sm);
  if (diffMin <= 0) diffMin += 24 * 60;
  return Math.round((diffMin / 60) * 100) / 100;
}

function calcDailyDuration(
  startDate: string,
  endDate: string,
  workHoursPerDayStr: string,
): number {
  const perDay = Number(workHoursPerDayStr) > 0 ? Number(workHoursPerDayStr) : 12;
  if (!startDate || !endDate) return perDay;
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return perDay;
  const days = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86_400_000));
  return Math.round(days * perDay * 100) / 100;
}

/**
 * Даты и время разведены по разным полям. Слитый datetime-local позволял
 * завести смену на 36 часов и не заметить этого: карточка печатала только
 * часы, без даты окончания.
 */
export function ShiftWhenFields({
  values = {},
  onHoursChange,
}: {
  values?: Values;
  onHoursChange?: (hours: number) => void;
}) {
  const [kind, setKind] = useState(values.kind === "DAILY" ? "DAILY" : "HOURLY");
  const [date, setDate] = useState(values.date ?? "");
  const [startTime, setStartTime] = useState(values.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(values.endTime ?? "17:00");
  const [startDate, setStartDate] = useState(values.startDate ?? "");
  const [endDate, setEndDate] = useState(values.endDate ?? "");
  const [checkInTime, setCheckInTime] = useState(values.checkInTime ?? "14:00");
  const [workHoursPerDay, setWorkHoursPerDay] = useState(
    values.workHoursPerDay ? String(values.workHoursPerDay) : "",
  );
  const [todayStr, setTodayStr] = useState("");
  const [nowMs, setNowMs] = useState<number | null>(null);
  const startTimeRef = useRef<HTMLInputElement>(null);
  const checkInTimeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTodayStr(formatLocalYmd(now));
      setNowMs(now.getTime());
    };
    updateClock();
    const timer = setInterval(updateClock, 30_000);
    return () => clearInterval(timer);
  }, []);

  const isEditingUnchangedStart =
    (kind === "HOURLY" &&
      Boolean(values.date) &&
      date === values.date &&
      startTime === (values.startTime ?? "09:00")) ||
    (kind === "DAILY" &&
      Boolean(values.startDate) &&
      startDate === values.startDate &&
      checkInTime === (values.checkInTime ?? "14:00"));

  const selectedStart =
    kind === "DAILY"
      ? parseLocalDateTime(startDate, checkInTime)
      : parseLocalDateTime(date, startTime);

  const isPastStart =
    !isEditingUnchangedStart &&
    nowMs !== null &&
    selectedStart !== null &&
    selectedStart.getTime() <= nowMs;

  useEffect(() => {
    const msg = isPastStart
      ? "Время начала смены уже прошло — укажите дату и время в будущем"
      : "";
    if (kind === "HOURLY") {
      startTimeRef.current?.setCustomValidity(msg);
      checkInTimeRef.current?.setCustomValidity("");
    } else {
      checkInTimeRef.current?.setCustomValidity(msg);
      startTimeRef.current?.setCustomValidity("");
    }
  }, [isPastStart, kind, date, startTime, startDate, checkInTime]);

  const computedHours =
    kind === "DAILY"
      ? calcDailyDuration(startDate, endDate, workHoursPerDay)
      : calcHourlyDuration(startTime, endTime);

  useEffect(() => {
    onHoursChange?.(computedHours);
  }, [computedHours, onHoursChange]);

  const overnight =
    date && startTime && endTime
      ? buildHourlyRange(date, startTime, endTime)
      : null;

  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-semibold text-ink-900">Когда</div>
        {computedHours > 0 && (
          <span className="text-xs font-medium text-black/55 tabular-nums">
            Длительность: {computedHours} ч
          </span>
        )}
      </div>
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
              min={!values.date && todayStr ? todayStr : undefined}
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
                ref={startTimeRef}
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
              <input
                name="startDate"
                type="date"
                min={!values.startDate && todayStr ? todayStr : undefined}
                className="input"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Выезд</label>
              <input
                name="endDate"
                type="date"
                min={startDate || (!values.endDate && todayStr ? todayStr : undefined)}
                className="input"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Время заезда</label>
              <input
                ref={checkInTimeRef}
                name="checkInTime"
                type="time"
                className="input"
                required
                value={checkInTime}
                onChange={(e) => setCheckInTime(e.target.value)}
              />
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
                value={workHoursPerDay}
                onChange={(e) => setWorkHoursPerDay(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-ink-500">
            Человек живёт на объекте, но работает не круглые сутки. Это число
            соискатель и увидит — по нему он считает свою ставку в час.
          </p>
        </>
      )}
      {isPastStart && (
        <p className="text-xs font-medium text-[#BE123C]">
          Время начала уже прошло — укажите дату и время позже текущего момента.
        </p>
      )}
    </div>
  );
}
