"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  Building2,
  Clock,
  AlertTriangle,
  Wallet,
} from "lucide-react";
import { DAY_NAMES_SHORT, formatRub } from "@/lib/datetime";

export interface WorkerCalendarItem {
  appId: string;
  shiftId: string;
  title: string;
  positionName: string;
  employerName: string;
  address: string;
  payment: number;
  status: "HIRED" | "PENDING";
  initiator: string;
  shiftStartIso: string;
  shiftEndIso: string;
  whenLabel: string;
  hasConflictWithHired: boolean;
  conflictTitle: string | null;
}

const MONTH_NAMES = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDayHeading(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y!, m! - 1, d!);
  return date.toLocaleDateString("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function daysCoveredBy(startIso: string, endIso: string): string[] {
  const start = new Date(startIso);
  const rawEnd = new Date(endIso);
  // Если смена заканчивается ровно в 00:00, этот следующий день не занимаем
  const end =
    rawEnd.getTime() > start.getTime()
      ? new Date(rawEnd.getTime() - 1)
      : start;
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  const keys: string[] = [];
  let guard = 0;
  while (cursor.getTime() <= last.getTime() && guard < 62) {
    keys.push(toYmd(cursor));
    cursor.setDate(cursor.getDate() + 1);
    guard++;
  }
  return keys;
}

export function WorkerCalendar({
  items,
  todayIso,
}: {
  items: WorkerCalendarItem[];
  todayIso: string;
}) {
  const today = useMemo(() => new Date(todayIso), [todayIso]);
  const todayKey = useMemo(() => toYmd(today), [today]);

  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDay, setSelectedDay] = useState(todayKey);

  const byDay = useMemo(() => {
    const map = new Map<string, WorkerCalendarItem[]>();
    for (const item of items) {
      for (const key of daysCoveredBy(item.shiftStartIso, item.shiftEndIso)) {
        const list = map.get(key);
        if (list) list.push(item);
        else map.set(key, [item]);
      }
    }
    for (const [, list] of map) {
      list.sort((a, b) => {
        if (a.status !== b.status) return a.status === "HIRED" ? -1 : 1;
        return new Date(a.shiftStartIso).getTime() - new Date(b.shiftStartIso).getTime();
      });
    }
    return map;
  }, [items]);

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const firstWeekday = (first.getDay() + 6) % 7; // Пн = 0 ... Вс = 6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;

    return Array.from({ length: totalCells }, (_, idx) => {
      const dayNum = idx - firstWeekday + 1;
      const date = new Date(viewYear, viewMonth, dayNum);
      const inMonth = date.getMonth() === viewMonth;
      const key = toYmd(date);
      const dayItems = byDay.get(key) ?? [];
      const hiredCount = dayItems.filter((i) => i.status === "HIRED").length;
      const pendingCount = dayItems.filter((i) => i.status === "PENDING").length;
      const hasConflict = dayItems.some((i) => i.hasConflictWithHired);
      return {
        key,
        dayNum: date.getDate(),
        inMonth,
        isToday: key === todayKey,
        hiredCount,
        pendingCount,
        hasConflict,
      };
    });
  }, [viewYear, viewMonth, byDay, todayKey]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setSelectedDay(todayKey);
  };

  const selectedItems = byDay.get(selectedDay) ?? [];
  const hiredTotal = items.filter((i) => i.status === "HIRED").length;

  return (
    <section className="rounded-[24px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[#5250F7]" />
            <h2 className="text-lg font-medium text-[#111111]">Мой календарь смен</h2>
          </div>
          <p className="text-xs font-light text-black/55 mt-0.5">
            {hiredTotal > 0
              ? `Подтверждено смен: ${hiredTotal}. На занятые даты и время отклик на другие смены закрыт автоматически.`
              : "Здесь отображаются ваши подтверждённые смены и активные отклики, чтобы расписание не накладывалось."}
          </p>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-black/60 flex-wrap">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#84CC16]" />
            Подтверждено
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
            Ожидает ответа
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E]" />
            Наложение
          </span>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1.15fr,1fr] gap-6 items-start">
        {/* Левая колонка: сетка месяца */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#111111]">
              {MONTH_NAMES[viewMonth]} {viewYear}
            </div>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={goToday}
                className="px-2.5 py-1 rounded-full text-xs font-medium text-black/60 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
              >
                Сегодня
              </button>
              <button
                type="button"
                onClick={prevMonth}
                aria-label="Предыдущий месяц"
                className="p-1.5 rounded-full text-black/55 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={nextMonth}
                aria-label="Следующий месяц"
                className="p-1.5 rounded-full text-black/55 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-black/40 pb-1">
            {DAY_NAMES_SHORT.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              const isSelected = cell.key === selectedDay;
              const hasHired = cell.hiredCount > 0;
              const hasPending = cell.pendingCount > 0;

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelectedDay(cell.key)}
                  className={`relative h-11 sm:h-12 rounded-xl flex flex-col items-center justify-center gap-1 transition-all border text-xs tabular-nums ${
                    isSelected
                      ? "bg-[#111111] text-white border-[#111111] font-semibold"
                      : hasHired
                        ? "bg-[#ECFCCB] text-[#1A2E05] border-[#84CC16]/40 hover:border-[#65A30D] font-medium"
                        : cell.isToday
                          ? "bg-[#EEF2FF] text-[#3730A3] border-[#5250F7]/30 font-semibold"
                          : cell.inMonth
                            ? "bg-white text-[#111111] border-black/[0.06] hover:bg-[#F4F4F5]"
                            : "bg-transparent text-black/25 border-transparent hover:bg-[#F4F4F5]/50"
                  }`}
                >
                  <span>{cell.dayNum}</span>
                  {(hasHired || hasPending || cell.hasConflict) && (
                    <span className="flex items-center gap-0.5">
                      {hasHired && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isSelected ? "bg-[#A3D133]" : "bg-[#65A30D]"
                          }`}
                        />
                      )}
                      {hasPending && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            cell.hasConflict ? "bg-[#F43F5E]" : "bg-[#F59E0B]"
                          }`}
                        />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Правая колонка: смены выбранного дня */}
        <div className="rounded-[20px] bg-[#F4F4F5] p-4 space-y-3 min-h-[220px]">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-medium text-[#111111] capitalize">
              {formatDayHeading(selectedDay)}
            </div>
            {selectedItems.length > 0 && (
              <span className="text-xs text-black/50 tabular-nums">
                {selectedItems.length}
              </span>
            )}
          </div>

          {selectedItems.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-black/55">Свободный день — смен нет</p>
              <Link
                href="/feed"
                className="inline-flex items-center justify-center rounded-full bg-white border border-black/10 px-4 py-1.5 text-xs font-medium text-[#111111] hover:bg-black/[0.04] transition-colors"
              >
                Посмотреть открытые смены
              </Link>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {selectedItems.map((item) => (
                <li key={`${item.appId}-${selectedDay}`}>
                  <Link
                    href={`/shift/${item.shiftId}`}
                    className="block rounded-2xl bg-white p-3.5 border border-black/[0.06] hover:border-black/20 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-medium text-black/50">
                        {item.positionName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          item.status === "HIRED"
                            ? "bg-[#A3D133] text-[#1A2E05]"
                            : item.initiator === "HR"
                              ? "bg-[#EEF2FF] text-[#4338CA]"
                              : "bg-[#FEF3C7] text-[#92400E]"
                        }`}
                      >
                        {item.status === "HIRED"
                          ? "Подтверждено"
                          : item.initiator === "HR"
                            ? "Приглашение"
                            : "На рассмотрении"}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-[#111111] leading-snug">
                      {item.title}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-black/60">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#5250F7]" />
                        {item.whenLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Wallet className="w-3 h-3 text-black/40" />
                        {formatRub(item.payment)} ₽
                      </span>
                    </div>

                    <div className="flex items-center gap-1 text-xs text-black/55 truncate">
                      <Building2 className="w-3 h-3 text-black/35 shrink-0" />
                      <span className="truncate">{item.employerName}</span>
                    </div>

                    {item.hasConflictWithHired && (
                      <div className="pt-1.5 flex items-start gap-1.5 text-[11px] text-[#9F1239]">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          Пересекается с подтверждённой сменой
                          {item.conflictTitle ? ` «${item.conflictTitle}»` : ""}
                        </span>
                      </div>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
