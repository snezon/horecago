"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  AlertTriangle,
  Plus,
  Search,
  UserPlus,
  X,
  Star,
  Mail,
} from "lucide-react";
import { addAgencyWorker } from "../shifts/actions";
import { sendWorkerInvites } from "../actions";

export interface WorkerFeedbackItem {
  id: string;
  hotelName: string;
  shiftTitle: string;
  dateLabel: string;
  rating: number;
  note: string | null;
}

export interface AgencyWorkerRow {
  id: string;
  name: string;
  initials: string;
  phone: string | null;
  email: string;
  city: string | null;
  positions: string[];
  hasMedBook: boolean;
  hasInn: boolean;
  hasPassport: boolean;
  sbState: "APPROVED" | "PENDING" | "BLOCKED" | "NONE";
  isTop: boolean;
  sbHotelsLabel: string | null;
  shiftsCount: number;
  avgRating: number | null;
  ratingsCount: number;
  noShows: number;
  lateCount: number;
  feedback: WorkerFeedbackItem[];
}

export interface AgencyInviteRow {
  id: string;
  email: string;
  status: string;
  createdAtLabel: string;
}

interface Props {
  agencyName: string;
  workers: AgencyWorkerRow[];
  invites: AgencyInviteRow[];
  positions: { id: number; name: string }[];
  bannerOk?: string;
  bannerError?: string;
}

type TabKey = "all" | "top" | "approved" | "pending" | "invited";
type SortKey = "rating" | "shifts" | "name";

function sbPill(state: AgencyWorkerRow["sbState"]) {
  if (state === "APPROVED") {
    return { label: "Допущен СБ", cls: "bg-[#A3D133] text-[#1A2E05]" };
  }
  if (state === "BLOCKED") {
    return { label: "Отказ / ЧС", cls: "bg-[#FBCFE8] text-[#9D174D]" };
  }
  if (state === "PENDING") {
    return { label: "На проверке СБ", cls: "bg-[#FEF3C7] text-[#92400E]" };
  }
  return { label: "Новый", cls: "bg-black/[0.06] text-black/60" };
}

function ratingBadgeStyle(rating: number): string {
  if (rating >= 4.5) return "bg-[#ECFCCB] text-[#3F6212]";
  if (rating >= 3.5) return "bg-[#FEF3C7] text-[#92400E]";
  return "bg-[#FBCFE8] text-[#9D174D]";
}

export function AgencyWorkersBoard({
  agencyName,
  workers,
  invites,
  positions,
  bannerOk,
  bannerError,
}: Props) {
  const [tab, setTab] = useState<TabKey>("all");
  const [query, setQuery] = useState("");
  const [posFilter, setPosFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("rating");
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"quick" | "invite">("quick");
  const [selectedWorker, setSelectedWorker] = useState<AgencyWorkerRow | null>(null);

  useEffect(() => {
    if (!addOpen && !selectedWorker) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAddOpen(false);
        setSelectedWorker(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, selectedWorker]);

  const counts = useMemo(() => {
    let top = 0;
    let approved = 0;
    let pending = 0;
    for (const w of workers) {
      if (w.isTop || (w.avgRating !== null && w.avgRating >= 4.5)) top++;
      if (w.sbState === "APPROVED") approved++;
      else if (w.sbState === "PENDING" || w.sbState === "NONE") pending++;
    }
    return {
      all: workers.length,
      top,
      approved,
      pending,
      invited: invites.length,
    };
  }, [workers, invites]);

  const filteredWorkers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = workers.filter((w) => {
      if (tab === "top" && !w.isTop && (w.avgRating === null || w.avgRating < 4.5)) return false;
      if (tab === "approved" && w.sbState !== "APPROVED") return false;
      if (tab === "pending" && w.sbState !== "PENDING" && w.sbState !== "NONE") return false;
      if (posFilter !== "ALL" && !w.positions.includes(posFilter)) return false;
      if (q) {
        const hay = `${w.name} ${w.phone ?? ""} ${w.positions.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "rating") {
        const ar = a.avgRating ?? -1;
        const br = b.avgRating ?? -1;
        if (br !== ar) return br - ar;
        if (b.shiftsCount !== a.shiftsCount) return b.shiftsCount - a.shiftsCount;
        return a.name.localeCompare(b.name, "ru");
      }
      if (sortBy === "shifts") {
        if (b.shiftsCount !== a.shiftsCount) return b.shiftsCount - a.shiftsCount;
        return (b.avgRating ?? -1) - (a.avgRating ?? -1);
      }
      return a.name.localeCompare(b.name, "ru");
    });
  }, [workers, tab, posFilter, query, sortBy]);

  return (
    <div className="space-y-6">
      {/* Шапка */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-light text-black/45 mb-1.5">
            HR-агентство · {agencyName}
          </p>
          <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
            Сотрудники
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
            База персонала, рейтинги от супервайзеров отелей, документы и допуски СБ.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setAddMode("quick");
            setAddOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors shrink-0 self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4" />
          Добавить сотрудника
        </button>
      </div>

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

      {/* Плоские табы + поиск, фильтр позиции и сортировка */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-black/[0.08]">
        <div className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              { key: "all", label: "Все", count: counts.all },
              { key: "top", label: "Топ-рейтинг", count: counts.top },
              { key: "approved", label: "Допущены СБ", count: counts.approved },
              { key: "pending", label: "На проверке", count: counts.pending },
              { key: "invited", label: "Приглашения", count: counts.invited },
            ] as const
          ).map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
                  active
                    ? "border-[#111111] text-[#111111] font-medium"
                    : "border-transparent text-black/45 hover:text-[#111111] font-normal"
                }`}
              >
                <span>{item.label}</span>
                <span className={`text-xs tabular-nums ${active ? "text-black/50" : "text-black/35"}`}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {tab !== "invited" && (
          <div className="flex items-center gap-3 pb-2.5 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-black/40 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ФИО или телефон"
                className="rounded-full bg-[#F4F4F5] pl-8 pr-3.5 py-1.5 text-xs text-[#111111] placeholder:text-black/40 focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25 w-44"
              />
            </div>

            <select
              value={posFilter}
              onChange={(e) => setPosFilter(e.target.value)}
              aria-label="Фильтр по должности"
              className="bg-transparent border-0 py-1 pr-5 pl-0 text-xs sm:text-[13px] text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
            >
              <option value="ALL">Все должности</option>
              {positions.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Сортировка"
              className="bg-transparent border-0 py-1 pr-5 pl-0 text-xs sm:text-[13px] text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
            >
              <option value="rating">По рейтингу ↓</option>
              <option value="shifts">По сменам ↓</option>
              <option value="name">По имени А–Я</option>
            </select>
          </div>
        )}
      </div>

      {/* Вкладка «Приглашения» */}
      {tab === "invited" ? (
        invites.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
            <p className="text-base font-medium text-[#111111] mb-1">
              Отправленных email-приглашений нет
            </p>
            <p className="text-sm font-light text-black/50 mb-5">
              Вы можете добавлять сотрудников сразу по телефону или рассылать приглашения списком.
            </p>
            <button
              type="button"
              onClick={() => {
                setAddMode("invite");
                setAddOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium"
            >
              <Mail className="w-4 h-4" />
              Отправить приглашения
            </button>
          </div>
        ) : (
          <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="grid grid-cols-[1.6fr_1fr_1fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Email</span>
              <span>Отправлено</span>
              <span className="text-right">Статус</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {invites.map((inv) => (
                <div
                  key={inv.id}
                  className="grid grid-cols-[1.6fr_1fr_1fr] gap-3 items-center px-5 py-3.5 text-sm"
                >
                  <span className="font-medium text-[#111111] truncate">{inv.email}</span>
                  <span className="text-xs font-light text-black/50">{inv.createdAtLabel}</span>
                  <div className="text-right">
                    <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FEF3C7] text-[#92400E]">
                      {inv.status === "ACCEPTED"
                        ? "Принято"
                        : inv.status === "EXPIRED"
                          ? "Просрочено"
                          : "Ожидает"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : filteredWorkers.length === 0 ? (
        <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
          <p className="text-base font-medium text-[#111111] mb-1">
            {workers.length === 0 ? "В базе агентства пока нет сотрудников" : "Никто не найден по фильтру"}
          </p>
          <p className="text-sm font-light text-black/50 mb-5">
            Добавьте сотрудника за 15 секунд — он сразу станет доступен при подаче на смены.
          </p>
          <button
            type="button"
            onClick={() => {
              setAddMode("quick");
              setAddOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium"
          >
            <Plus className="w-4 h-4" />
            Добавить сотрудника
          </button>
        </div>
      ) : (
        <>
          {/* Desktop таблица сотрудников с выделенной колонкой «Рейтинг» */}
          <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="grid grid-cols-[1.7fr_1fr_1.05fr_1fr_1.1fr_0.7fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Сотрудник</span>
              <span>Должности</span>
              <span>Документы</span>
              <span>Допуск СБ</span>
              <span>Рейтинг и отзывы</span>
              <span className="text-right">Смены</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {filteredWorkers.map((w) => {
                const sb = sbPill(w.sbState);
                return (
                  <div
                    key={w.id}
                    className="grid grid-cols-[1.7fr_1fr_1.05fr_1fr_1.1fr_0.7fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                        {w.initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-sm text-[#111111] truncate">
                            {w.name}
                          </span>
                          {w.isTop && (
                            <span className="px-1.5 py-0.5 rounded bg-[#ECFCCB] text-[#3F6212] text-[10px] font-semibold shrink-0">
                              Топ
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-light text-black/50 truncate">
                          {w.phone || w.email}
                          {w.city ? ` · ${w.city}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-black/70 truncate">
                      {w.positions.length > 0 ? w.positions.join(", ") : "Не указаны"}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          w.hasMedBook
                            ? "bg-[#ECFCCB] text-[#3F6212]"
                            : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        ЛМК
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          w.hasInn
                            ? "bg-[#ECFCCB] text-[#3F6212]"
                            : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        ИНН
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          w.hasPassport
                            ? "bg-[#ECFCCB] text-[#3F6212]"
                            : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        Паспорт
                      </span>
                    </div>

                    <div>
                      <span
                        className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${sb.cls}`}
                      >
                        {sb.label}
                      </span>
                      {w.sbHotelsLabel && (
                        <div className="text-[10px] font-light text-black/45 mt-0.5 truncate">
                          {w.sbHotelsLabel}
                        </div>
                      )}
                    </div>

                    {/* Выделенная колонка рейтинга + клик для просмотра отзывов отелей */}
                    <div>
                      {w.avgRating !== null ? (
                        <button
                          type="button"
                          onClick={() => setSelectedWorker(w)}
                          className="text-left group"
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums ${ratingBadgeStyle(w.avgRating)}`}
                            >
                              <Star className="w-3 h-3 fill-current" />
                              {w.avgRating.toFixed(1)}
                            </span>
                            <span className="text-[11px] font-light text-black/50 group-hover:text-[#4F46E5] transition-colors">
                              {w.ratingsCount}{" "}
                              {w.ratingsCount === 1
                                ? "оценка"
                                : w.ratingsCount < 5
                                  ? "оценки"
                                  : "оценок"}
                            </span>
                          </div>
                          {(w.noShows > 0 || w.lateCount > 0) && (
                            <div className="text-[10px] text-[#BE123C] mt-0.5">
                              {w.noShows > 0 ? `Невыходы: ${w.noShows}` : ""}
                              {w.noShows > 0 && w.lateCount > 0 ? " · " : ""}
                              {w.lateCount > 0 ? `Опоздания: ${w.lateCount}` : ""}
                            </div>
                          )}
                        </button>
                      ) : (
                        <div>
                          <span className="text-xs font-light text-black/35">Нет оценок</span>
                          {(w.noShows > 0 || w.lateCount > 0) && (
                            <div className="text-[10px] text-[#BE123C] mt-0.5">
                              {w.noShows > 0 ? `Невыходы: ${w.noShows}` : ""}
                              {w.noShows > 0 && w.lateCount > 0 ? " · " : ""}
                              {w.lateCount > 0 ? `Опоздания: ${w.lateCount}` : ""}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="text-right tabular-nums text-sm font-medium text-[#111111]">
                      {w.shiftsCount}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile карточки сотрудников */}
          <div className="md:hidden space-y-3">
            {filteredWorkers.map((w) => {
              const sb = sbPill(w.sbState);
              return (
                <div
                  key={w.id}
                  className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                        {w.initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-sm text-[#111111] truncate">
                            {w.name}
                          </span>
                          {w.isTop && (
                            <span className="px-1.5 py-0.5 rounded bg-[#ECFCCB] text-[#3F6212] text-[10px] font-semibold shrink-0">
                              Топ
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-light text-black/50 truncate">
                          {w.phone || w.email}
                        </div>
                      </div>
                    </div>
                    {w.avgRating !== null ? (
                      <button
                        type="button"
                        onClick={() => setSelectedWorker(w)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 ${ratingBadgeStyle(w.avgRating)}`}
                      >
                        <Star className="w-3 h-3 fill-current" />
                        {w.avgRating.toFixed(1)}
                      </button>
                    ) : (
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${sb.cls}`}>
                        {sb.label}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-light text-black/60 truncate">
                      {w.positions.length > 0 ? w.positions.join(" · ") : "Должность не указана"}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${sb.cls}`}>
                      {sb.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-black/[0.05]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                          w.hasMedBook ? "bg-[#ECFCCB] text-[#3F6212]" : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        ЛМК
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                          w.hasInn ? "bg-[#ECFCCB] text-[#3F6212]" : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        ИНН
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                          w.hasPassport ? "bg-[#ECFCCB] text-[#3F6212]" : "bg-black/[0.05] text-black/40"
                        }`}
                      >
                        Паспорт
                      </span>
                    </div>
                    <div className="text-xs font-medium text-[#111111] tabular-nums">
                      {w.shiftsCount} смен
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Модалка отзывов и оценок сотрудника от отелей */}
      {selectedWorker &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setSelectedWorker(null)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">{selectedWorker.name}</h2>
                  <div className="flex items-center gap-2 mt-1 text-xs text-black/55">
                    {selectedWorker.avgRating !== null && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${ratingBadgeStyle(selectedWorker.avgRating)}`}
                      >
                        <Star className="w-3 h-3 fill-current" />
                        {selectedWorker.avgRating.toFixed(1)}
                      </span>
                    )}
                    <span>{selectedWorker.shiftsCount} смен</span>
                    {selectedWorker.noShows > 0 && (
                      <span className="text-[#BE123C]">· Невыходы: {selectedWorker.noShows}</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedWorker(null)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedWorker.feedback.length === 0 ? (
                <p className="text-sm font-light text-black/50 py-4 text-center">
                  Отзывов супервайзеров пока нет.
                </p>
              ) : (
                <div className="divide-y divide-black/[0.06]">
                  {selectedWorker.feedback.map((f) => (
                    <div key={f.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#4F46E5]">{f.hotelName}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#111111]">
                          <Star className="w-3 h-3 fill-[#F59E0B] text-[#F59E0B]" />
                          {f.rating}
                          <span className="font-light text-black/40 ml-1">{f.dateLabel}</span>
                        </span>
                      </div>
                      <div className="text-xs font-light text-black/55">{f.shiftTitle}</div>
                      {f.note && (
                        <p className="text-xs text-[#111111] bg-[#F4F4F5] rounded-xl px-3 py-2 mt-1">
                          {f.note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {/* Модалка добавления сотрудника / приглашения по email */}
      {addOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setAddOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">Добавить сотрудника</h2>
                  <p className="text-xs font-light text-black/55 mt-1">
                    Добавьте работника сразу в базу или отправьте email-приглашения списком.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-5 border-b border-black/[0.08]">
                <button
                  type="button"
                  onClick={() => setAddMode("quick")}
                  className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
                    addMode === "quick"
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111]"
                  }`}
                >
                  В базу сразу
                </button>
                <button
                  type="button"
                  onClick={() => setAddMode("invite")}
                  className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors ${
                    addMode === "invite"
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111]"
                  }`}
                >
                  Пригласить по email
                </button>
              </div>

              {addMode === "quick" ? (
                <form action={addAgencyWorker} className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1.5">ФИО *</label>
                      <input name="name" required placeholder="Алексей Смирнов" className="input !text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1.5">
                        Телефон *
                      </label>
                      <input name="phone" required placeholder="+7 999 000-00-00" className="input !text-sm" />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1.5">
                        Основная должность
                      </label>
                      <select name="positionId" className="input !text-sm">
                        <option value="">Не выбрана</option>
                        {positions.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1.5">Город</label>
                      <input name="city" defaultValue="Москва" className="input !text-sm" />
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-medium text-black/60">
                      Документы для проверки СБ и Jump (опционально)
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <input name="inn" placeholder="ИНН (12 цифр)" className="input !py-2 !text-xs" />
                      <input name="medBookNumber" placeholder="№ медкнижки (ЛМК)" className="input !py-2 !text-xs" />
                      <input name="passportSeries" placeholder="Паспорт серия (4)" className="input !py-2 !text-xs" />
                      <input name="passportNumber" placeholder="Паспорт номер (6)" className="input !py-2 !text-xs" />
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-black/70 pt-1 cursor-pointer">
                      <input type="checkbox" name="hasMedBook" defaultChecked />
                      Есть действующая медкнижка
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    Сохранить сотрудника
                  </button>
                </form>
              ) : (
                <form action={sendWorkerInvites} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-black/65 mb-1.5">
                      Email-адреса сотрудников (по одному в строке)
                    </label>
                    <textarea
                      name="emails"
                      rows={5}
                      required
                      placeholder={"ivan@example.com\nmaria@example.com"}
                      className="input !text-sm resize-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                  >
                    <Mail className="w-4 h-4" />
                    Отправить приглашения
                  </button>
                </form>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
