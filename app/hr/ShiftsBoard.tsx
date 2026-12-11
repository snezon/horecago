"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  Plus,
  Send,
  Zap,
  Users,
} from "lucide-react";
import {
  DAY_NAMES_SHORT,
  addDays,
  formatRub,
  startOfWeekMonday,
  timeRangeShort,
  ymdKey,
} from "@/lib/datetime";
import { publishShiftToAgencies } from "./shifts/actions";

export interface ShiftBoardItem {
  id: string;
  title: string;
  positionName: string;
  gradeName: string | null;
  departmentName: string | null;
  creatorName: string | null;
  kind: string; // "HOURLY" | "DAILY"
  status: string; // "REQUESTED" | "OPEN" | "CLOSED" | "CANCELLED"
  isUrgent: boolean;
  visibility: string;
  shiftStartIso: string;
  shiftEndIso: string;
  whenLabel: string;
  hoursCount: number;
  hourlyRate: number | null;
  payment: number;
  headcount: number;
  hiredCount: number;
  pendingCount: number;
  invitedCount: number;
  checkedInCount: number;
  completedWorkersCount: number;
  confirmedWorkersCount: number;
  hasStarted: boolean;
  bucket: "recruiting" | "staffed" | "ongoing" | "completed";
  isBurned: boolean;
}

interface Props {
  shifts: ShiftBoardItem[];
  canCreate: boolean;
  canDispatch: boolean; // HR / Owner (право AGENCIES)
  canCheckin: boolean;
  departments: string[];
  nowIso: string;
}

type TabKey = "recruiting" | "staffed" | "ongoing" | "completed";
type ViewMode = "table" | "schedule";

function statusPill(s: ShiftBoardItem): {
  label: string;
  className: string;
  barColor: string;
} {
  if (s.status === "CANCELLED") {
    return {
      label: "Отменена",
      className: "bg-black/[0.06] text-black/50",
      barColor: "bg-black/25",
    };
  }
  if (s.bucket === "ongoing") {
    if (s.checkedInCount > 0) {
      return {
        label:
          s.hiredCount < s.headcount
            ? `На объекте · ${s.checkedInCount}/${s.hiredCount} (добор)`
            : `На объекте · ${s.checkedInCount}/${s.hiredCount}`,
        className: "bg-[#A3D133] text-[#1A2E05]",
        barColor: "bg-[#A3D133]",
      };
    }
    if (s.completedWorkersCount > 0) {
      return {
        label:
          s.hiredCount < s.headcount
            ? `Закрыто ${s.completedWorkersCount}/${s.hiredCount} · добор`
            : `Закрыто ${s.completedWorkersCount}/${s.hiredCount}`,
        className: "bg-[#ECFCCB] text-[#3F6212]",
        barColor: "bg-[#84CC16]",
      };
    }
    if (s.hiredCount < s.headcount) {
      return {
        label: `Идёт · добор ${s.hiredCount}/${s.headcount}`,
        className: "bg-[#FEF3C7] text-[#92400E]",
        barColor: "bg-[#F59E0B]",
      };
    }
    return {
      label: `Ждём чекин · 0/${s.hiredCount}`,
      className: "bg-[#ECFCCB] text-[#3F6212]",
      barColor: "bg-[#84CC16]",
    };
  }
  if (s.bucket === "completed") {
    if (s.hiredCount === 0) {
      return {
        label: `Не состоялась · 0/${s.headcount}`,
        className: "bg-[#FBCFE8] text-[#9D174D]",
        barColor: "bg-[#F43F5E]",
      };
    }
    if (s.confirmedWorkersCount >= s.hiredCount && s.hiredCount >= s.headcount) {
      return {
        label: "Завершена · в сверке",
        className: "bg-[#A3D133] text-[#1A2E05]",
        barColor: "bg-[#A3D133]",
      };
    }
    if (s.isBurned || s.hiredCount < s.headcount) {
      return {
        label: `Недобор · ${s.hiredCount}/${s.headcount}`,
        className: "bg-[#FBCFE8] text-[#9D174D]",
        barColor: "bg-[#F43F5E]",
      };
    }
    return {
      label: "Завершена",
      className: "bg-[#A3D133] text-[#1A2E05]",
      barColor: "bg-[#A3D133]",
    };
  }
  if (s.bucket === "staffed") {
    if (s.status === "CLOSED" && s.hiredCount < s.headcount) {
      return {
        label: "Закрыта",
        className: "bg-black/[0.06] text-black/60",
        barColor: "bg-black/25",
      };
    }
    return {
      label: `Укомплектована · ${s.hiredCount}/${s.headcount}`,
      className: "bg-[#A3D133] text-[#1A2E05]",
      barColor: "bg-[#A3D133]",
    };
  }
  // bucket === "recruiting" (Поиск персонала)
  if (s.status === "REQUESTED") {
    return {
      label: "Ждёт HR",
      className: "bg-[#EEF2FF] text-[#4338CA]",
      barColor: "bg-[#5250F7]",
    };
  }
  if (s.hasStarted && s.hiredCount === 0) {
    return {
      label: "Нет людей · добор",
      className: "bg-[#FBCFE8] text-[#9D174D]",
      barColor: "bg-[#F43F5E]",
    };
  }
  if (s.pendingCount > 0) {
    return {
      label: `Отклики: ${s.pendingCount}`,
      className: "bg-[#FEF3C7] text-[#92400E]",
      barColor: "bg-[#F59E0B]",
    };
  }
  if (s.invitedCount > 0) {
    return {
      label: `Ждём ответ: ${s.invitedCount}`,
      className: "bg-[#EEF2FF] text-[#4338CA]",
      barColor: "bg-[#5250F7]",
    };
  }
  if (s.isUrgent) {
    return {
      label: "Экстрастафф",
      className: "bg-[#FBCFE8] text-[#9D174D]",
      barColor: "bg-[#F43F5E]",
    };
  }
  return {
    label: "Идёт набор",
    className: "bg-black/[0.06] text-[#111111]",
    barColor: "bg-[#5250F7]",
  };
}

function DispatchButton({ shiftId, compact = false }: { shiftId: string; compact?: boolean }) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const fd = new FormData();
        fd.set("id", shiftId);
        startTransition(async () => {
          await publishShiftToAgencies(fd);
        });
      }}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white font-medium hover:bg-[#2C2C2E] transition-colors disabled:opacity-50 ${
        compact ? "px-3 py-1.5 text-[11px]" : "px-4 py-2 text-xs w-full sm:w-auto"
      }`}
    >
      <Send className="w-3 h-3 shrink-0" />
      {pending ? "Отправляем…" : compact ? "Агентствам" : "Отправить агентствам"}
    </button>
  );
}

function RowAction({
  s,
  canDispatch,
  canCheckin,
  fullWidth = false,
}: {
  s: ShiftBoardItem;
  canDispatch: boolean;
  canCheckin: boolean;
  fullWidth?: boolean;
}) {
  const widthCls = fullWidth ? "w-full justify-center" : "";

  if (s.bucket === "ongoing") {
    if (canCheckin) {
      return (
        <Link
          href="/hr/checkin"
          className={`inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors ${widthCls}`}
        >
          Открыть чекин
        </Link>
      );
    }
    return (
      <Link
        href={`/hr/shifts/${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
      >
        Подробнее
      </Link>
    );
  }

  if (s.bucket === "completed") {
    return (
      <Link
        href={`/hr/shifts/new?from=${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
      >
        Повторить
      </Link>
    );
  }

  if (s.bucket === "staffed") {
    return (
      <Link
        href={`/hr/shifts/${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
      >
        Состав ({s.hiredCount}/{s.headcount})
      </Link>
    );
  }

  // Открытые смены
  if (s.status === "REQUESTED") {
    if (canDispatch) {
      return <DispatchButton shiftId={s.id} />;
    }
    return (
      <Link
        href={`/hr/shifts/${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
      >
        У HR · открыть
      </Link>
    );
  }

  if (s.pendingCount > 0 && canDispatch) {
    return (
      <Link
        href={`/hr/shifts/${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors ${widthCls}`}
      >
        Разобрать ({s.pendingCount})
      </Link>
    );
  }

  if (s.invitedCount > 0 && canDispatch) {
    return (
      <Link
        href={`/hr/shifts/${s.id}`}
        className={`inline-flex items-center gap-1.5 rounded-full bg-white border border-black/15 text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
      >
        Ждём ответ ({s.invitedCount})
      </Link>
    );
  }

  return (
    <Link
      href={`/hr/shifts/${s.id}`}
      className={`inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors ${widthCls}`}
    >
      Открыть
    </Link>
  );
}

export function ShiftsBoard({
  shifts,
  canCreate,
  canDispatch,
  canCheckin,
  departments,
  nowIso,
}: Props) {
  const counts = useMemo(() => {
    let recruiting = 0;
    let staffed = 0;
    let ongoing = 0;
    let completed = 0;
    let requested = 0;
    for (const s of shifts) {
      if (s.bucket === "recruiting") {
        recruiting++;
        if (s.status === "REQUESTED") requested++;
      } else if (s.bucket === "staffed") {
        staffed++;
      } else if (s.bucket === "ongoing") {
        ongoing++;
      } else {
        completed++;
      }
    }
    return { recruiting, staffed, ongoing, completed, requested };
  }, [shifts]);

  const [tab, setTab] = useState<TabKey>("recruiting");
  const [view, setView] = useState<ViewMode>("table");
  const [deptFilter, setDeptFilter] = useState<string>("ALL");
  const [onlyRequested, setOnlyRequested] = useState<boolean>(false);
  const [weekOffset, setWeekOffset] = useState<number>(0);

  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const todayKey = useMemo(() => ymdKey(now), [now]);

  const filteredByDept = useMemo(() => {
    if (deptFilter === "ALL") return shifts;
    return shifts.filter((s) => s.departmentName === deptFilter);
  }, [shifts, deptFilter]);

  const tableRows = useMemo(() => {
    return filteredByDept.filter((s) => {
      if (s.bucket !== tab) return false;
      if (tab === "recruiting" && onlyRequested && s.status !== "REQUESTED") return false;
      return true;
    });
  }, [filteredByDept, tab, onlyRequested]);

  // Недельная сетка для режима «Расписание»
  const weekDays = useMemo(() => {
    const baseMonday = startOfWeekMonday(now);
    const monday = addDays(baseMonday, weekOffset * 7);
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(monday, i);
      const key = ymdKey(date);
      const dayShifts = filteredByDept.filter((s) => {
        const start = new Date(s.shiftStartIso);
        return ymdKey(start) === key;
      });
      return {
        date,
        key,
        dayName: DAY_NAMES_SHORT[i],
        dayNum: date.getDate(),
        monthShort: date.toLocaleDateString("ru-RU", { month: "short" }).replace(".", ""),
        isToday: key === todayKey,
        shifts: dayShifts,
      };
    });
  }, [now, weekOffset, todayKey, filteredByDept]);

  const weekLabel = useMemo(() => {
    const first = weekDays[0];
    const last = weekDays[6];
    if (!first || !last) return "";
    if (first.monthShort === last.monthShort) {
      return `${first.dayNum} – ${last.dayNum} ${last.monthShort}`;
    }
    return `${first.dayNum} ${first.monthShort} – ${last.dayNum} ${last.monthShort}`;
  }, [weekDays]);

  return (
    <div className="space-y-5">
      {/* Плоская строка навигации без вложенных пилюль */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-black/[0.08]">
        {view === "table" ? (
          <div className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                { key: "recruiting", label: "Поиск персонала", count: counts.recruiting },
                { key: "staffed", label: "Укомплектованы", count: counts.staffed },
                { key: "ongoing", label: "Идут сейчас", count: counts.ongoing },
                { key: "completed", label: "Завершены", count: counts.completed },
              ] as const
            ).map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setTab(item.key);
                    if (item.key !== "recruiting") setOnlyRequested(false);
                  }}
                  className={`inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
                    active
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111] font-normal"
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`text-xs tabular-nums ${
                      active ? "text-black/50" : "text-black/35"
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 pb-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              className="p-1.5 rounded-full text-black/50 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
              aria-label="Предыдущая неделя"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset(0)}
              className="px-1 text-sm font-medium text-[#111111] hover:opacity-70 tabular-nums"
            >
              {weekLabel}
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              className="p-1.5 rounded-full text-black/50 hover:text-[#111111] hover:bg-black/[0.05] transition-colors"
              aria-label="Следующая неделя"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {weekOffset !== 0 && (
              <button
                type="button"
                onClick={() => setWeekOffset(0)}
                className="ml-1 text-xs font-medium text-[#5250F7] hover:underline"
              >
                Сегодня
              </button>
            )}
          </div>
        )}

        {/* Справа: спокойный фильтр по ЦФО и плоский переключатель вида */}
        <div className="flex items-center gap-4 pb-2.5 self-start sm:self-auto flex-wrap">
          {departments.length > 1 && (
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              aria-label="Фильтр по подразделению"
              className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] font-normal text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
            >
              <option value="ALL">Все подразделения</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}

          {departments.length > 1 && (
            <span className="hidden sm:block w-px h-4 bg-black/10" aria-hidden="true" />
          )}

          <div className="inline-flex items-center gap-4">
            <button
              type="button"
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 text-xs sm:text-[13px] transition-colors ${
                view === "table"
                  ? "text-[#111111] font-medium"
                  : "text-black/45 hover:text-[#111111] font-normal"
              }`}
            >
              <List className={`w-3.5 h-3.5 ${view === "table" ? "text-[#5250F7]" : ""}`} />
              Таблица
            </button>
            <button
              type="button"
              onClick={() => setView("schedule")}
              className={`inline-flex items-center gap-1.5 text-xs sm:text-[13px] transition-colors ${
                view === "schedule"
                  ? "text-[#111111] font-medium"
                  : "text-black/45 hover:text-[#111111] font-normal"
              }`}
            >
              <Calendar className={`w-3.5 h-3.5 ${view === "schedule" ? "text-[#5250F7]" : ""}`} />
              Расписание
            </button>
          </div>
        </div>
      </div>

      {/* Компактная подсказка HR о запросах от супервайзеров (только если они есть) */}
      {canDispatch && counts.requested > 0 && view === "table" && tab === "recruiting" && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-[20px] bg-[#EEF2FF] px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5 text-[#312E81]">
            <span className="w-2 h-2 rounded-full bg-[#5250F7] shrink-0" />
            <span>
              <b className="font-medium">
                {counts.requested}{" "}
                {counts.requested === 1 ? "запрос от супервайзера" : "запроса от супервайзеров"}
              </b>{" "}
              <span className="font-light text-[#312E81]/80">
                ждёт проверки ставки и отправки агентствам
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOnlyRequested((v) => !v)}
            className="text-xs font-medium text-[#4338CA] hover:underline"
          >
            {onlyRequested ? "Показать все в поиске" : "Показать только запросы"}
          </button>
        </div>
      )}

      {/* РЕЖИМ 1: ТАБЛИЦА — прямо на белом фоне, без лишней серой обёртки */}
      {view === "table" ? (
        <div>
          {tableRows.length === 0 ? (
            <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
              <p className="text-base font-medium text-[#111111] mb-1">
                {tab === "ongoing"
                  ? "Прямо сейчас активных смен с персоналом нет"
                  : tab === "staffed"
                    ? "Укомплектованных будущих смен пока нет"
                    : tab === "completed"
                      ? "Завершённых смен пока нет"
                      : "Смен в поиске персонала сейчас нет"}
              </p>
              <p className="text-sm font-light text-black/50 mb-5 max-w-md mx-auto">
                {tab === "ongoing"
                  ? "Сюда попадают смены, которые уже начались и на которых есть утверждённые сотрудники."
                  : tab === "staffed"
                    ? "Когда все места по смене будут закрыты, она перейдёт сюда и будет ждать выхода персонала."
                    : tab === "completed"
                      ? "Прошедшие, отменённые и несостоявшиеся смены будут храниться здесь."
                      : canCreate
                        ? canDispatch
                          ? "Создайте смену — аккредитованные агентства и свободные исполнители увидят её сразу."
                          : "Разместите запрос на персонал — HR отеля проверит ставку и отправит агентствам."
                        : "Новые смены появятся здесь автоматически."}
              </p>
              {tab === "recruiting" && canCreate && (
                <Link
                  href="/hr/shifts/new"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {canDispatch ? "Новая смена" : "Запросить смену"}
                </Link>
              )}
            </div>
          ) : (
            <>
              {/* Desktop: Белая таблица с индиго-шапкой прямо на белом холсте */}
              <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
                <div className="grid grid-cols-[2.2fr_1.35fr_0.85fr_0.9fr_1.05fr_1.15fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                  <span>Смена и подразделение</span>
                  <span>Когда</span>
                  <span>Набор</span>
                  <span>Ставка</span>
                  <span>Статус</span>
                  <span className="text-right">Действие</span>
                </div>

                <div className="divide-y divide-black/[0.05]">
                  {tableRows.map((s) => {
                    const pill = statusPill(s);
                    const pct = Math.min(100, Math.round((s.hiredCount / Math.max(1, s.headcount)) * 100));
                    return (
                      <div
                        key={s.id}
                        className="grid grid-cols-[2.2fr_1.35fr_0.85fr_0.9fr_1.05fr_1.15fr] gap-3 items-center px-5 py-4 hover:bg-[#FAFAFB] transition-colors"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/hr/shifts/${s.id}`}
                            className="font-medium text-[14px] text-[#111111] hover:text-[#4F46E5] transition-colors block truncate"
                          >
                            {s.title}
                          </Link>
                          <div className="flex items-center gap-2 mt-1 text-[12px] font-light text-black/50 truncate">
                            <span>{s.positionName}</span>
                            {s.gradeName && <span>· {s.gradeName}</span>}
                            {s.departmentName && <span className="truncate">· {s.departmentName}</span>}
                          </div>
                          {s.isUrgent && s.bucket === "recruiting" && (
                            <span className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-medium text-[#9D174D]">
                              <Zap className="w-3 h-3" />
                              Срочно (&lt;72ч)
                            </span>
                          )}
                        </div>

                        <div className="text-[13px] text-[#111111]">
                          <div className="font-normal">{s.whenLabel}</div>
                          <div className="text-[11px] font-light text-black/45 mt-0.5">
                            {s.hoursCount} ч
                          </div>
                        </div>

                        <div>
                          <div className="text-[13px] font-medium text-[#111111] tabular-nums">
                            {s.hiredCount}{" "}
                            <span className="font-light text-black/40">/ {s.headcount}</span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-16 rounded-full bg-black/[0.06] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${pill.barColor}`}
                              style={{ width: `${Math.max(pct, s.hiredCount > 0 ? 18 : 0)}%` }}
                            />
                          </div>
                        </div>

                        <div className="tabular-nums">
                          <div className="text-[13px] font-medium text-[#111111]">
                            {s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч` : `${formatRub(s.payment)} ₽`}
                          </div>
                          {s.hourlyRate && (
                            <div className="text-[11px] font-light text-black/45 mt-0.5">
                              {formatRub(s.payment)} ₽/смена
                            </div>
                          )}
                        </div>

                        <div>
                          <span
                            className={`inline-flex items-center px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${pill.className}`}
                          >
                            {pill.label}
                          </span>
                        </div>

                        <div className="flex justify-end">
                          <RowAction
                            s={s}
                            canDispatch={canDispatch}
                            canCheckin={canCheckin}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Mobile: Чистые парящие карточки без горизонтального скролла */}
              <div className="md:hidden space-y-3">
                {tableRows.map((s) => {
                  const pill = statusPill(s);
                  const pct = Math.min(100, Math.round((s.hiredCount / Math.max(1, s.headcount)) * 100));
                  return (
                    <div
                      key={s.id}
                      className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_16px_rgba(0,0,0,0.03)] space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={`/hr/shifts/${s.id}`}
                          className="font-medium text-[15px] text-[#111111] leading-snug"
                        >
                          {s.title}
                        </Link>
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${pill.className}`}
                        >
                          {pill.label}
                        </span>
                      </div>

                      <div className="text-xs font-light text-black/55 space-y-1">
                        <div className="flex items-center gap-1.5 text-[#111111]/80 font-normal">
                          <Clock className="w-3.5 h-3.5 text-black/40 shrink-0" />
                          <span>
                            {s.whenLabel} ({s.hoursCount} ч)
                          </span>
                        </div>
                        <div>
                          {s.positionName}
                          {s.departmentName ? ` · ${s.departmentName}` : ""}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 pt-1 border-t border-black/[0.05]">
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#111111] tabular-nums">
                            <Users className="w-3.5 h-3.5 text-black/40" />
                            {s.hiredCount}/{s.headcount}
                          </span>
                          <div className="h-1.5 w-14 rounded-full bg-black/[0.06] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${pill.barColor}`}
                              style={{ width: `${Math.max(pct, s.hiredCount > 0 ? 18 : 0)}%` }}
                            />
                          </div>
                        </div>
                        <div className="text-xs font-medium text-[#111111] tabular-nums">
                          {s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч` : `${formatRub(s.payment)} ₽`}
                        </div>
                      </div>

                      <div className="pt-1">
                        <RowAction
                          s={s}
                          canDispatch={canDispatch}
                          canCheckin={canCheckin}
                          fullWidth
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : (
        /* РЕЖИМ 2: РАСПИСАНИЕ ПО ДНЯМ НЕДЕЛИ — колонки дней прямо на белом холсте */
        <div className="space-y-3">
          {/* Легенда статусов */}
          <div className="flex items-center gap-4 flex-wrap text-[11px] font-light text-black/55 px-0.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#5250F7]" /> Ждёт HR / у агентств
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F59E0B]" /> Есть кандидаты
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F43F5E]" /> Экстрастафф / недобор
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#A3D133]" /> Укомплектована / на объекте
            </span>
          </div>

          {/* Desktop 7-дневная сетка */}
          <div className="hidden lg:grid lg:grid-cols-7 gap-3">
            {weekDays.map((day) => (
              <div
                key={day.key}
                className={`rounded-[22px] bg-[#F4F4F5] p-3 min-h-[260px] flex flex-col ${
                  day.isToday ? "ring-2 ring-[#5250F7]" : ""
                }`}
              >
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-black/[0.06]">
                  <div>
                    <div className="text-[11px] font-light text-black/45 uppercase">
                      {day.dayName}
                    </div>
                    <div className="text-sm font-medium text-[#111111]">
                      {day.dayNum} {day.monthShort}
                    </div>
                  </div>
                  {day.isToday ? (
                    <span className="px-2 py-0.5 rounded-full bg-[#5250F7] text-white text-[10px] font-medium">
                      Сегодня
                    </span>
                  ) : (
                    canCreate && (
                      <Link
                        href="/hr/shifts/new"
                        title="Добавить смену"
                        className="w-6 h-6 rounded-full bg-white text-black/45 hover:bg-[#111111] hover:text-white inline-flex items-center justify-center transition-colors shadow-sm"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </Link>
                    )
                  )}
                </div>

                <div className="space-y-2 flex-1">
                  {day.shifts.length === 0 ? (
                    <div className="text-[11px] font-light text-black/30 py-6 text-center">
                      Нет смен
                    </div>
                  ) : (
                    day.shifts.map((s) => {
                      const pill = statusPill(s);
                      return (
                        <div
                          key={s.id}
                          className="rounded-2xl bg-white hover:shadow-[0_6px_18px_rgba(0,0,0,0.07)] p-2.5 transition-all shadow-[0_2px_8px_rgba(0,0,0,0.04)] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-medium text-black/60 tabular-nums">
                              {timeRangeShort(s.shiftStartIso, s.shiftEndIso)}
                            </span>
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${pill.barColor}`}
                              title={pill.label}
                            />
                          </div>
                          <Link
                            href={s.bucket === "ongoing" && canCheckin ? "/hr/checkin" : `/hr/shifts/${s.id}`}
                            className="block text-[12px] font-medium text-[#111111] leading-snug hover:text-[#4F46E5] line-clamp-2"
                          >
                            {s.positionName}
                          </Link>
                          {s.departmentName && (
                            <div className="text-[10px] font-light text-black/50 truncate">
                              {s.departmentName}
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1 text-[11px]">
                            <span className="font-medium text-[#111111] tabular-nums">
                              {s.hiredCount}/{s.headcount}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${pill.className}`}
                            >
                              {s.status === "CANCELLED"
                                ? "Отменена"
                                : s.bucket === "ongoing"
                                  ? s.checkedInCount > 0
                                    ? "На объекте"
                                    : s.completedWorkersCount > 0
                                      ? `Закр. ${s.completedWorkersCount}/${s.hiredCount}`
                                      : "Чекин"
                                  : s.bucket === "completed"
                                    ? s.hiredCount === 0
                                      ? "Не сост."
                                      : s.isBurned || s.hiredCount < s.headcount
                                        ? "Недобор"
                                        : "Завершена"
                                    : s.bucket === "staffed"
                                      ? "Набрано"
                                      : s.status === "REQUESTED"
                                        ? "Ждёт HR"
                                        : s.hasStarted && s.hiredCount === 0
                                          ? "Добор"
                                          : s.pendingCount > 0
                                            ? `+${s.pendingCount}`
                                            : s.invitedCount > 0
                                              ? `Ждём ${s.invitedCount}`
                                              : s.isUrgent
                                                ? "Срочно"
                                                : "Набор"}
                            </span>
                          </div>
                          {s.status === "REQUESTED" && canDispatch && (
                            <div className="pt-1">
                              <DispatchButton shiftId={s.id} compact />
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Mobile + Tablet: Вертикальная лента по дням недели */}
          <div className="lg:hidden space-y-3">
            {weekDays.map((day) => {
              if (day.shifts.length === 0 && !day.isToday) return null;
              return (
                <div key={day.key} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#111111]">
                        {day.dayName}, {day.dayNum} {day.monthShort}
                      </span>
                      {day.isToday && (
                        <span className="px-2 py-0.5 rounded-full bg-[#5250F7] text-white text-[10px] font-medium">
                          Сегодня
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-light text-black/45">
                      {day.shifts.length === 0 ? "Нет смен" : `${day.shifts.length} смен`}
                    </span>
                  </div>

                  {day.shifts.length === 0 ? (
                    <div className="rounded-[18px] bg-white/70 px-4 py-3 text-xs font-light text-black/45">
                      На сегодня смен не запланировано
                    </div>
                  ) : (
                    day.shifts.map((s) => {
                      const pill = statusPill(s);
                      return (
                        <div
                          key={s.id}
                          className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-medium text-[#5250F7] tabular-nums">
                                {timeRangeShort(s.shiftStartIso, s.shiftEndIso)} · {s.hiredCount}/{s.headcount} чел
                              </div>
                              <Link
                                href={`/hr/shifts/${s.id}`}
                                className="text-sm font-medium text-[#111111] block mt-0.5"
                              >
                                {s.title}
                              </Link>
                              {s.departmentName && (
                                <div className="text-xs font-light text-black/50 mt-0.5">
                                  {s.departmentName}
                                </div>
                              )}
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${pill.className}`}
                            >
                              {pill.label}
                            </span>
                          </div>
                          <RowAction
                            s={s}
                            canDispatch={canDispatch}
                            canCheckin={canCheckin}
                            fullWidth
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}

            {weekDays.every((d) => d.shifts.length === 0) && (
              <div className="rounded-[20px] bg-white py-10 px-4 text-center text-sm font-light text-black/50">
                На этой неделе смен нет. Переключите неделю или добавьте новую заявку.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
