"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  Plus,
  Send,
  Users,
  X,
  Zap,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { createAgencyShift, submitAgencyCandidate } from "./actions";

export interface AgencyShiftAppItem {
  id: string;
  workerName: string;
  workerPhone: string | null;
  status: string; // PENDING | HIRED | REJECTED
  quotedHourlyRate: number | null;
  actualHours: number | null;
  checkedInAtIso: string | null;
  checkedOutAtIso: string | null;
}

export interface AgencyShiftItem {
  id: string;
  title: string;
  hotelId: string;
  hotelName: string;
  positionName: string;
  gradeName: string | null;
  departmentName: string | null;
  status: string; // OPEN | CLOSED
  isUrgent: boolean;
  shiftStartIso: string;
  shiftEndIso: string;
  whenLabel: string;
  hoursCount: number;
  hourlyRate: number | null;
  payment: number;
  headcount: number;
  hiredCount: number;
  commissionPct: number;
  paymentDays: number;
  bucket: "active" | "in_progress" | "completed";
  myApplications: AgencyShiftAppItem[];
}

export interface AgencyHotelOption {
  id: string;
  name: string;
  departments: { id: string; name: string }[];
}

export interface AgencyWorkerOption {
  id: string;
  name: string;
  phone: string | null;
}

export interface PositionOption {
  id: number;
  name: string;
}

interface Props {
  agencyName: string;
  shifts: AgencyShiftItem[];
  hotels: AgencyHotelOption[];
  workers: AgencyWorkerOption[];
  positions: PositionOption[];
  nowIso: string;
  bannerOk?: string;
  bannerError?: string;
}

type TabKey = "active" | "in_progress" | "completed";
type ViewMode = "table" | "schedule";

const DAY_NAMES_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function formatRub(n: number): string {
  return n.toLocaleString("ru-RU");
}

function startOfWeekMonday(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function ymdKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function timeRangeShort(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const fmt = (d: Date) =>
    d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${fmt(s)}–${fmt(e)}`;
}

function shiftStatusMeta(s: AgencyShiftItem): {
  label: string;
  className: string;
  dotColor: string;
} {
  const myHired = s.myApplications.filter((a) => a.status === "HIRED");
  const myPending = s.myApplications.filter((a) => a.status === "PENDING");
  const checkedIn = myHired.filter((a) => a.checkedInAtIso && !a.checkedOutAtIso).length;

  if (s.bucket === "in_progress") {
    return {
      label:
        checkedIn > 0
          ? `На объекте · ${checkedIn}`
          : myHired.length > 0
            ? `Идёт · наши ${myHired.length}`
            : "Идёт сейчас",
      className: "bg-[#A3D133] text-[#1A2E05]",
      dotColor: "bg-[#A3D133]",
    };
  }
  if (s.bucket === "completed") {
    const confirmedHours = myHired.reduce((acc, a) => acc + (a.actualHours ?? 0), 0);
    if (confirmedHours > 0) {
      return {
        label: `Подтверждено · ${Math.round(confirmedHours)} ч`,
        className: "bg-[#A3D133] text-[#1A2E05]",
        dotColor: "bg-[#A3D133]",
      };
    }
    if (myHired.length > 0) {
      return {
        label: "На сверке",
        className: "bg-[#FEF3C7] text-[#92400E]",
        dotColor: "bg-[#F59E0B]",
      };
    }
    return {
      label: "Завершена",
      className: "bg-black/[0.06] text-black/60",
      dotColor: "bg-black/30",
    };
  }
  // Активные
  if (myHired.length > 0 && s.hiredCount >= s.headcount) {
    return {
      label: `Наши утверждены (${myHired.length})`,
      className: "bg-[#A3D133] text-[#1A2E05]",
      dotColor: "bg-[#A3D133]",
    };
  }
  if (myPending.length > 0) {
    return {
      label: `Подано: ${myPending.length}`,
      className: "bg-[#FEF3C7] text-[#92400E]",
      dotColor: "bg-[#F59E0B]",
    };
  }
  if (s.isUrgent) {
    return {
      label: "Экстрастафф",
      className: "bg-[#FBCFE8] text-[#9D174D]",
      dotColor: "bg-[#F43F5E]",
    };
  }
  if (s.status === "CLOSED" || s.hiredCount >= s.headcount) {
    return {
      label: "Укомплектована",
      className: "bg-[#A3D133] text-[#1A2E05]",
      dotColor: "bg-[#A3D133]",
    };
  }
  return {
    label: "Открыт набор",
    className: "bg-[#EEF2FF] text-[#4338CA]",
    dotColor: "bg-[#5250F7]",
  };
}

export function AgencyShiftsBoard({
  agencyName,
  shifts,
  hotels,
  workers,
  positions,
  nowIso,
  bannerOk,
  bannerError,
}: Props) {
  const [tab, setTab] = useState<TabKey>("active");
  const [view, setView] = useState<ViewMode>("table");
  const [hotelFilter, setHotelFilter] = useState<string>("ALL");
  const [weekOffset, setWeekOffset] = useState<number>(0);

  // Модалки: подача кандидата / просмотр состава / создание смены
  const [assignShift, setAssignShift] = useState<AgencyShiftItem | null>(null);
  const [candidateMode, setCandidateMode] = useState<"existing" | "quick">("existing");
  const [createOpen, setCreateOpen] = useState(false);
  const [createHotelId, setCreateHotelId] = useState<string>(hotels[0]?.id ?? "");

  useEffect(() => {
    if (!assignShift && !createOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAssignShift(null);
        setCreateOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assignShift, createOpen]);

  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const todayKey = useMemo(() => ymdKey(now), [now]);
  const tomorrowYmd = useMemo(() => ymdKey(addDays(now, 1)), [now]);

  const filteredByHotel = useMemo(() => {
    if (hotelFilter === "ALL") return shifts;
    return shifts.filter((s) => s.hotelId === hotelFilter);
  }, [shifts, hotelFilter]);

  const counts = useMemo(() => {
    let active = 0;
    let inProgress = 0;
    let completed = 0;
    for (const s of filteredByHotel) {
      if (s.bucket === "active") active++;
      else if (s.bucket === "in_progress") inProgress++;
      else completed++;
    }
    return { active, inProgress, completed };
  }, [filteredByHotel]);

  const tableRows = useMemo(
    () => filteredByHotel.filter((s) => s.bucket === tab),
    [filteredByHotel, tab],
  );

  const weekDays = useMemo(() => {
    const baseMonday = startOfWeekMonday(now);
    const monday = addDays(baseMonday, weekOffset * 7);
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(monday, i);
      const key = ymdKey(date);
      const dayShifts = filteredByHotel.filter((s) => ymdKey(new Date(s.shiftStartIso)) === key);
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
  }, [now, weekOffset, todayKey, filteredByHotel]);

  const weekLabel = useMemo(() => {
    const first = weekDays[0];
    const last = weekDays[6];
    if (!first || !last) return "";
    if (first.monthShort === last.monthShort) {
      return `${first.dayNum} – ${last.dayNum} ${last.monthShort}`;
    }
    return `${first.dayNum} ${first.monthShort} – ${last.dayNum} ${last.monthShort}`;
  }, [weekDays]);

  const selectedCreateHotel = hotels.find((h) => h.id === createHotelId) ?? hotels[0];

  return (
    <div className="space-y-6">
      {/* Шапка раздела */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-light text-black/45 mb-1.5">
            HR-агентство · {agencyName}
          </p>
          <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
            Смены
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
            Заявки от аккредитованных отелей, текущие выходы на объект и закрытые смены в табель.
          </p>
        </div>

        {hotels.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setCreateHotelId(hotels[0]?.id ?? "");
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Новая смена
          </button>
        )}
      </div>

      {/* Уведомления после действий */}
      {bannerOk && (
        <div className="rounded-[18px] bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{bannerOk}</span>
        </div>
      )}
      {bannerError && (
        <div className="rounded-[18px] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{bannerError}</span>
        </div>
      )}

      {/* Плоская строка навигации без вложенных пилюль */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-black/[0.08]">
        {view === "table" ? (
          <div className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                { key: "active", label: "Активные", count: counts.active },
                { key: "in_progress", label: "В процессе", count: counts.inProgress },
                { key: "completed", label: "Завершённые", count: counts.completed },
              ] as const
            ).map((item) => {
              const isActive = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
                    isActive
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111] font-normal"
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`text-xs tabular-nums ${
                      isActive ? "text-black/50" : "text-black/35"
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

        <div className="flex items-center gap-4 pb-2.5 self-start sm:self-auto flex-wrap">
          {hotels.length > 1 && (
            <>
              <select
                value={hotelFilter}
                onChange={(e) => setHotelFilter(e.target.value)}
                aria-label="Фильтр по отелю"
                className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] font-normal text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
              >
                <option value="ALL">Все отели</option>
                {hotels.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
              <span className="hidden sm:block w-px h-4 bg-black/10" aria-hidden="true" />
            </>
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

      {/* РЕЖИМ 1: ТАБЛИЦА прямо на белом холсте */}
      {view === "table" ? (
        hotels.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
            <p className="text-base font-medium text-[#111111] mb-1">
              Агентство ещё не подключено ни к одному отелю
            </p>
            <p className="text-sm font-light text-black/50 max-w-md mx-auto">
              Попросите управляющего или HR отеля добавить вас в разделе «Настройки» — после этого заявки появятся здесь автоматически.
            </p>
          </div>
        ) : tableRows.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
            <p className="text-base font-medium text-[#111111] mb-1">
              {tab === "in_progress"
                ? "Прямо сейчас активных смен нет"
                : tab === "completed"
                  ? "Завершённых смен пока нет"
                  : "Открытых заявок пока нет"}
            </p>
            <p className="text-sm font-light text-black/50 mb-5 max-w-md mx-auto">
              {tab === "active"
                ? "Новые заявки от аккредитованных отелей появятся здесь, либо вы можете создать смену сами."
                : "Как только смены перейдут в этот статус, они отобразятся в таблице."}
            </p>
            {tab === "active" && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors"
              >
                <Plus className="w-4 h-4" />
                Создать смену
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop таблица с индиго-шапкой */}
            <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
              <div className="grid grid-cols-[2.2fr_1.3fr_0.9fr_0.9fr_1.1fr_1.2fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                <span>Смена и отель</span>
                <span>Когда</span>
                <span>Места</span>
                <span>Ставка</span>
                <span>Статус</span>
                <span className="text-right">Действие</span>
              </div>

              <div className="divide-y divide-black/[0.05]">
                {tableRows.map((s) => {
                  const meta = shiftStatusMeta(s);
                  const remaining = Math.max(0, s.headcount - s.hiredCount);
                  const canSubmit = s.bucket === "active" && s.status === "OPEN" && remaining > 0;
                  const myHired = s.myApplications.filter((a) => a.status === "HIRED");

                  return (
                    <div
                      key={s.id}
                      className="grid grid-cols-[2.2fr_1.3fr_0.9fr_0.9fr_1.1fr_1.2fr] gap-3 items-center px-5 py-4 hover:bg-[#FAFAFB] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[14px] text-[#111111] truncate">
                          {s.title}
                        </div>
                        <div className="text-[12px] font-light text-black/50 mt-0.5 truncate">
                          <span className="font-normal text-[#4F46E5]">{s.hotelName}</span>
                          {" · "}
                          {s.positionName}
                          {s.departmentName ? ` · ${s.departmentName}` : ""}
                        </div>
                        {s.myApplications.length > 0 && (
                          <div className="text-[11px] font-light text-black/55 mt-1 truncate">
                            Наши: {s.myApplications.map((a) => a.workerName).join(", ")}
                          </div>
                        )}
                        {s.isUrgent && s.bucket === "active" && (
                          <span className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium text-[#9D174D]">
                            <Zap className="w-3 h-3" />
                            Экстрастафф (&lt;72ч)
                          </span>
                        )}
                      </div>

                      <div className="text-[13px] text-[#111111]">
                        <div>{s.whenLabel}</div>
                        <div className="text-[11px] font-light text-black/45 mt-0.5">
                          {s.hoursCount} ч
                        </div>
                      </div>

                      <div className="tabular-nums">
                        <div className="text-[13px] font-medium text-[#111111]">
                          {s.hiredCount}{" "}
                          <span className="font-light text-black/40">/ {s.headcount}</span>
                        </div>
                        <div className="text-[11px] font-light text-black/45 mt-0.5">
                          {remaining > 0 ? `нужно ещё ${remaining}` : "набрано"}
                        </div>
                      </div>

                      <div className="tabular-nums">
                        <div className="text-[13px] font-medium text-[#111111]">
                          {s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч` : `${formatRub(s.payment)} ₽`}
                        </div>
                        <div className="text-[11px] font-light text-black/45 mt-0.5">
                          оплата {s.paymentDays} дн.
                        </div>
                      </div>

                      <div>
                        <span
                          className={`inline-flex items-center px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${meta.className}`}
                        >
                          {meta.label}
                        </span>
                      </div>

                      <div className="flex justify-end">
                        {canSubmit ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCandidateMode(workers.length > 0 ? "existing" : "quick");
                              setAssignShift(s);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors whitespace-nowrap"
                          >
                            <Send className="w-3 h-3" />
                            Подать
                          </button>
                        ) : s.bucket === "completed" ? (
                          <Link
                            href="/agency/finance"
                            className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors whitespace-nowrap"
                          >
                            Начисления
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setCandidateMode(workers.length > 0 ? "existing" : "quick");
                              setAssignShift(s);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors whitespace-nowrap"
                          >
                            {myHired.length > 0 ? `Состав (${myHired.length})` : "Подробнее"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mobile карточки */}
            <div className="md:hidden space-y-3">
              {tableRows.map((s) => {
                const meta = shiftStatusMeta(s);
                const remaining = Math.max(0, s.headcount - s.hiredCount);
                const canSubmit = s.bucket === "active" && s.status === "OPEN" && remaining > 0;
                return (
                  <div
                    key={s.id}
                    className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_16px_rgba(0,0,0,0.03)] space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#4F46E5]">{s.hotelName}</div>
                        <div className="font-medium text-[15px] text-[#111111] leading-snug mt-0.5">
                          {s.title}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${meta.className}`}
                      >
                        {meta.label}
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

                    <div className="flex items-center justify-between pt-2 border-t border-black/[0.05] text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1 font-medium text-[#111111]">
                        <Users className="w-3.5 h-3.5 text-black/40" />
                        {s.hiredCount}/{s.headcount}
                      </span>
                      <span className="font-medium text-[#111111]">
                        {s.hourlyRate ? `${formatRub(s.hourlyRate)} ₽/ч` : `${formatRub(s.payment)} ₽`}
                      </span>
                    </div>

                    {canSubmit ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCandidateMode(workers.length > 0 ? "existing" : "quick");
                          setAssignShift(s);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white py-2.5 text-xs font-medium hover:bg-[#2C2C2E] transition-colors"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Подать кандидата
                      </button>
                    ) : s.bucket === "completed" ? (
                      <Link
                        href="/agency/finance"
                        className="w-full inline-flex items-center justify-center rounded-full border border-black/15 py-2.5 text-xs font-medium text-[#111111]"
                      >
                        Смотреть начисления
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAssignShift(s)}
                        className="w-full inline-flex items-center justify-center rounded-full border border-black/15 py-2.5 text-xs font-medium text-[#111111]"
                      >
                        Состав смены
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )
      ) : (
        /* РЕЖИМ 2: РАСПИСАНИЕ ПО НЕДЕЛЕ прямо на белом холсте */
        <div className="space-y-3">
          <div className="flex items-center gap-4 flex-wrap text-[11px] font-light text-black/55 px-0.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#5250F7]" /> Открыт набор
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F59E0B]" /> Подано на проверку
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F43F5E]" /> Экстрастафф
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#A3D133]" /> Наши утверждены / на объекте
            </span>
          </div>

          {/* Desktop 7 колонок */}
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
                    hotels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCreateOpen(true)}
                        title="Создать смену"
                        className="w-6 h-6 rounded-full bg-white text-black/45 hover:bg-[#111111] hover:text-white inline-flex items-center justify-center transition-colors shadow-sm"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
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
                      const meta = shiftStatusMeta(s);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setCandidateMode(workers.length > 0 ? "existing" : "quick");
                            setAssignShift(s);
                          }}
                          className="w-full text-left rounded-2xl bg-white hover:shadow-[0_6px_18px_rgba(0,0,0,0.07)] p-2.5 transition-all shadow-[0_2px_8px_rgba(0,0,0,0.04)] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-medium text-black/60 tabular-nums">
                              {timeRangeShort(s.shiftStartIso, s.shiftEndIso)}
                            </span>
                            <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotColor}`} />
                          </div>
                          <div className="text-[12px] font-medium text-[#111111] leading-snug line-clamp-2">
                            {s.positionName}
                          </div>
                          <div className="text-[10px] font-light text-[#4F46E5] truncate">
                            {s.hotelName}
                          </div>
                          <div className="flex items-center justify-between pt-1 text-[11px]">
                            <span className="font-medium text-[#111111] tabular-nums">
                              {s.hiredCount}/{s.headcount}
                            </span>
                            <span className="text-[10px] font-medium text-black/60 tabular-nums">
                              {s.hourlyRate ? `${s.hourlyRate} ₽/ч` : ""}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Mobile лента по дням */}
          <div className="lg:hidden space-y-3">
            {weekDays.map((day) => {
              if (day.shifts.length === 0 && !day.isToday) return null;
              return (
                <div key={day.key} className="space-y-2">
                  <div className="flex items-center justify-between px-0.5">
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
                  {day.shifts.map((s) => {
                    const meta = shiftStatusMeta(s);
                    return (
                      <div
                        key={s.id}
                        className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-medium text-[#5250F7] tabular-nums">
                              {timeRangeShort(s.shiftStartIso, s.shiftEndIso)} · {s.hotelName}
                            </div>
                            <div className="text-sm font-medium text-[#111111] mt-0.5">
                              {s.title}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAssignShift(s)}
                          className="w-full inline-flex items-center justify-center rounded-full bg-[#111111] text-white py-2 text-xs font-medium"
                        >
                          {s.bucket === "active" && s.status === "OPEN"
                            ? "Подать кандидата"
                            : "Состав смены"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* МОДАЛКА 1: Подача кандидата / состав смены */}
      {assignShift &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setAssignShift(null)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#4F46E5]">{assignShift.hotelName}</div>
                  <h2 className="text-xl font-medium text-[#111111] mt-0.5">{assignShift.title}</h2>
                  <p className="text-xs font-light text-black/55 mt-1">
                    {assignShift.whenLabel} · {assignShift.positionName}
                    {assignShift.hourlyRate ? ` · целевая ${assignShift.hourlyRate} ₽/ч` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAssignShift(null)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Уже поданные сотрудники агентства */}
              {assignShift.myApplications.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-black/60">Ваши сотрудники на этой смене</div>
                  <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.08] overflow-hidden">
                    {assignShift.myApplications.map((a) => (
                      <div key={a.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-[#111111] truncate">{a.workerName}</div>
                          <div className="text-[11px] font-light text-black/45">
                            {a.quotedHourlyRate ?? assignShift.hourlyRate} ₽/ч
                            {a.workerPhone ? ` · ${a.workerPhone}` : ""}
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-medium shrink-0 ${
                            a.status === "HIRED"
                              ? "bg-[#A3D133] text-[#1A2E05]"
                              : a.status === "REJECTED"
                                ? "bg-[#FBCFE8] text-[#9D174D]"
                                : "bg-[#FEF3C7] text-[#92400E]"
                          }`}
                        >
                          {a.status === "HIRED"
                            ? "Утверждён"
                            : a.status === "REJECTED"
                              ? "Отклонён"
                              : "Ждёт отель"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Форма подачи кандидата (только если смена открыта) */}
              {assignShift.bucket === "active" &&
                assignShift.status === "OPEN" &&
                assignShift.hiredCount < assignShift.headcount && (
                  <form action={submitAgencyCandidate} className="space-y-4">
                    <input type="hidden" name="shiftId" value={assignShift.id} />

                    <div className="flex items-center gap-5 border-b border-black/[0.08]">
                      <button
                        type="button"
                        onClick={() => setCandidateMode("existing")}
                        className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
                          candidateMode === "existing"
                            ? "border-[#111111] text-[#111111] font-medium"
                            : "border-transparent text-black/45 hover:text-[#111111]"
                        }`}
                      >
                        Из базы ({workers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCandidateMode("quick")}
                        className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
                          candidateMode === "quick"
                            ? "border-[#111111] text-[#111111] font-medium"
                            : "border-transparent text-black/45 hover:text-[#111111]"
                        }`}
                      >
                        Новый сотрудник
                      </button>
                    </div>

                    {candidateMode === "existing" ? (
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1.5">
                          Выберите сотрудника
                        </label>
                        <select name="workerId" required className="input !text-sm">
                          <option value="">Выберите из базы…</option>
                          {workers.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} {w.phone ? `(${w.phone})` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-black/65 mb-1.5">
                              ФИО *
                            </label>
                            <input
                              name="quickName"
                              required
                              placeholder="Иван Петров"
                              className="input !text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-black/65 mb-1.5">
                              Телефон *
                            </label>
                            <input
                              name="quickPhone"
                              required
                              placeholder="+7 999 000-00-00"
                              className="input !text-sm"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <input name="inn" placeholder="ИНН (12)" className="input !py-2 !text-xs" />
                          <input name="passportSeries" placeholder="Серия (4)" className="input !py-2 !text-xs" />
                          <input name="passportNumber" placeholder="Номер (6)" className="input !py-2 !text-xs" />
                          <input name="medBookNumber" placeholder="Медкнижка" className="input !py-2 !text-xs" />
                        </div>
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1.5">
                          Ваша ставка, ₽/час *
                        </label>
                        <input
                          name="quotedHourlyRate"
                          type="number"
                          min={100}
                          step={10}
                          required
                          defaultValue={assignShift.hourlyRate ?? 550}
                          className="input !text-sm font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1.5">
                          Комментарий для отеля
                        </label>
                        <input
                          name="note"
                          placeholder="Опыт, медкнижка, форма"
                          className="input !text-sm"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Отправить кандидата в отель
                    </button>
                  </form>
                )}
            </div>
          </div>,
          document.body,
        )}

      {/* МОДАЛКА 2: Создание новой смены */}
      {createOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setCreateOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">Новая смена</h2>
                  <p className="text-xs font-light text-black/55 mt-1">
                    Создайте смену для аккредитованного отеля — сразу сможете назначить сотрудников.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form action={createAgencyShift} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Отель-клиент *
                    </label>
                    <select
                      name="clientOrgId"
                      required
                      value={createHotelId}
                      onChange={(e) => setCreateHotelId(e.target.value)}
                      className="input !text-sm"
                    >
                      {hotels.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Подразделение (ЦФО)
                    </label>
                    <select name="departmentId" className="input !text-sm">
                      <option value="">Без подразделения</option>
                      {(selectedCreateHotel?.departments ?? []).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Должность *
                    </label>
                    <select name="positionId" required className="input !text-sm">
                      {positions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Название смены *
                    </label>
                    <input
                      name="title"
                      required
                      placeholder="Официанты · Завтрак"
                      className="input !text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">Дата *</label>
                    <input
                      name="date"
                      type="date"
                      required
                      defaultValue={tomorrowYmd}
                      className="input !text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">Начало *</label>
                    <input
                      name="startTime"
                      type="time"
                      required
                      defaultValue="09:00"
                      className="input !text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">Конец *</label>
                    <input
                      name="endTime"
                      type="time"
                      required
                      defaultValue="20:00"
                      className="input !text-sm"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Сколько человек *
                    </label>
                    <input
                      name="headcount"
                      type="number"
                      min={1}
                      max={50}
                      required
                      defaultValue={2}
                      className="input !text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Ставка, ₽/час *
                    </label>
                    <input
                      name="hourlyRate"
                      type="number"
                      min={100}
                      step={10}
                      required
                      defaultValue={600}
                      className="input !text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Создать смену
                </button>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
