"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { MapPin, Pencil, Search, Send, Star, Trash2, UserPlus } from "lucide-react";
import { Banner } from "@/components/ui/Banner";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { SbStatusBadge, ratingBadgeClass } from "@/components/ui/StatusBadge";
import { UnderlineTabs } from "@/components/ui/UnderlineTabs";
import { removeAgencyWorker } from "./actions";
import { InvitesAndRequestsView } from "./InvitesAndRequestsView";
import { PendingConsentModal } from "./PendingConsentModal";
import { WorkerEditorModal } from "./WorkerEditorModal";
import { WorkerFeedbackModal } from "./WorkerFeedbackModal";
import type {
  AgencyInviteRow,
  AgencyWorkerRow,
  PendingRepresentationRow,
} from "./types";

export type {
  AgencyInviteRow,
  AgencyWorkerRow,
  PendingRepresentationRow,
  WorkerFeedbackItem,
} from "./types";

interface Props {
  agencyName: string;
  workers: AgencyWorkerRow[];
  pendingRequests: PendingRepresentationRow[];
  invites: AgencyInviteRow[];
  positions: { id: number; name: string }[];
  canSendInvites: boolean;
  userEmail: string;
  hasSyntheticEmail: boolean;
  initialTab?: "all" | "invited";
  renderedAt?: number;
  bannerOk?: string;
  bannerError?: string;
}

type TabKey = "all" | "top" | "invited";
type SortKey = "rating" | "shifts" | "name";

export function AgencyWorkersBoard({
  agencyName,
  workers,
  pendingRequests,
  invites,
  positions,
  canSendInvites,
  userEmail,
  hasSyntheticEmail,
  initialTab,
  renderedAt,
  bannerOk,
  bannerError,
}: Props) {
  const [tab, setTab] = useState<TabKey>(initialTab ?? "all");
  const [query, setQuery] = useState("");
  const [posFilter, setPosFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("rating");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [selectedWorker, setSelectedWorker] = useState<AgencyWorkerRow | null>(null);
  const [selectedPending, setSelectedPending] = useState<PendingRepresentationRow | null>(null);
  const [modalError, setModalError] = useState<string | undefined>(undefined);
  const submittingRef = useRef(false);

  const markSubmitting = () => {
    submittingRef.current = true;
  };

  const prevInitialTabRef = useRef(initialTab);

  useEffect(() => {
    if (submittingRef.current) {
      submittingRef.current = false;
      if (!bannerError) {
        setEditorOpen(false);
        setEditingWorkerId(null);
        setSelectedPending(null);
        setModalError(undefined);
      } else {
        setModalError(bannerError);
      }
    }
    if (initialTab && initialTab !== prevInitialTabRef.current) {
      setTab(initialTab);
    }
    prevInitialTabRef.current = initialTab;
  }, [renderedAt, initialTab, bannerError]);

  const counts = useMemo(() => {
    let top = 0;
    for (const w of workers) {
      if (w.isTop || (w.avgRating !== null && w.avgRating >= 4.5)) top++;
    }
    return {
      all: workers.length,
      top,
      invited: pendingRequests.length + invites.length,
    };
  }, [workers, pendingRequests, invites]);

  const editingWorker = useMemo(
    () => (editingWorkerId ? workers.find((w) => w.id === editingWorkerId) ?? null : null),
    [editingWorkerId, workers],
  );

  const openEditWorker = (w: AgencyWorkerRow) => {
    setModalError(undefined);
    setEditingWorkerId(w.id);
    setEditorOpen(true);
  };

  const filteredWorkers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = workers.filter((w) => {
      if (tab === "top" && !w.isTop && (w.avgRating === null || w.avgRating < 4.5)) return false;
      if (posFilter !== "ALL" && !w.positions.includes(posFilter)) return false;
      if (q) {
        const hay = `${w.name} ${w.phone ?? ""} ${w.homeAddress ?? ""} ${w.positions.join(" ")}`.toLowerCase();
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-light text-black/45 mb-1.5">HR-агентство · {agencyName}</p>
          <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
            Сотрудники
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
            Ваша база персонала, отправленные приглашения, допуски СБ и рейтинги от отелей.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setModalError(undefined);
            setEditingWorkerId(null);
            setEditorOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors shrink-0 self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4" />
          Добавить сотрудника
        </button>
      </div>

      {bannerOk && <Banner tone="success">{bannerOk}</Banner>}
      {bannerError && <Banner tone="error">{bannerError}</Banner>}

      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-black/[0.08]">
        <UnderlineTabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: "all", label: "База агентства", count: counts.all },
            { key: "invited", label: "Приглашения и запросы", count: counts.invited },
            { key: "top", label: "Топ-рейтинг", count: counts.top },
          ]}
        />

        {tab !== "invited" && (
          <div className="flex items-center gap-3 pb-2.5 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-black/40 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ФИО, телефон, адрес"
                className="rounded-full bg-[#F4F4F5] pl-8 pr-3.5 py-1.5 text-xs text-[#111111] placeholder:text-black/40 focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25 w-48"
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
              <option value="rating">По рейтингу</option>
              <option value="shifts">По числу смен</option>
              <option value="name">По имени</option>
            </select>
          </div>
        )}
      </div>

      {tab === "invited" ? (
        <InvitesAndRequestsView
          pendingRequests={pendingRequests}
          invites={invites}
          onSelectPending={setSelectedPending}
          onSubmitting={markSubmitting}
        />
      ) : filteredWorkers.length === 0 ? (
        <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
          <p className="text-base font-medium text-[#111111] mb-1">
            {workers.length === 0
              ? "В базе агентства пока нет сотрудников"
              : "Никто не найден по фильтру"}
          </p>
          <p className="text-sm font-light text-black/50 max-w-md mx-auto">
            {workers.length === 0
              ? "Нажмите «Добавить сотрудника» выше — можно быстро завести карточку по фото паспорта и медкнижки или отправить приглашение на email."
              : "Попробуйте изменить поисковый запрос или сбросить фильтр по должностям."}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="grid grid-cols-[1.8fr_0.95fr_1.1fr_0.9fr_1fr_0.8fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Сотрудник и адрес</span>
              <span>Должности</span>
              <span>Документы · Jump</span>
              <span>Допуск СБ</span>
              <span>Рейтинг и отзывы</span>
              <span className="text-right">Смены</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {filteredWorkers.map((w) => (
                <div
                  key={w.id}
                  onClick={() => openEditWorker(w)}
                  className="grid grid-cols-[1.8fr_0.95fr_1.1fr_0.9fr_1fr_0.8fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                      {w.initials}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/worker/${w.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-medium text-sm text-[#111111] hover:text-[#4F46E5] hover:underline transition-colors truncate"
                          title="Открыть полную анкету сотрудника"
                        >
                          {w.name}
                        </Link>
                        {w.isTop && (
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFCCB] text-[#3F6212] text-[10px] font-semibold shrink-0">
                            Топ
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-light text-black/50 truncate">
                        {w.phone || w.email}
                      </div>
                      {(w.homeAddress || w.city) && (
                        <div className="flex items-center gap-1 text-[11px] font-light text-black/55 truncate mt-0.5">
                          <MapPin className="w-3 h-3 text-[#5250F7]/75 shrink-0" />
                          <span className="truncate">{w.homeAddress || w.city}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-black/70 truncate">
                    {w.positions.length > 0 ? w.positions.join(", ") : "Не указаны"}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <DocChip active={w.hasMedBook} label="ЛМК" />
                    <DocChip active={w.hasInn} label="ИНН" />
                    <DocChip active={w.hasPassport} label="Паспорт" />
                    {(w.npdStatus === "ACTIVE" || w.hasJump) && (
                      <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                        {w.hasJump ? "Jump" : "НПД"}
                      </span>
                    )}
                  </div>

                  <div>
                    <SbStatusBadge state={w.sbState} />
                    {w.sbHotelsLabel && (
                      <div className="text-[10px] font-light text-black/45 mt-0.5 truncate">
                        {w.sbHotelsLabel}
                      </div>
                    )}
                  </div>

                  <div onClick={(e) => e.stopPropagation()}>
                    {w.avgRating !== null ? (
                      <button
                        type="button"
                        onClick={() => setSelectedWorker(w)}
                        className="text-left group"
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums ${ratingBadgeClass(w.avgRating)}`}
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
                      <span className="text-xs font-light text-black/35">Нет оценок</span>
                    )}
                  </div>

                  <div
                    className="flex items-center justify-end gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="tabular-nums text-sm font-medium text-[#111111] mr-1">
                      {w.shiftsCount}
                    </span>
                    <Link
                      href={`/agency/shifts?workerId=${w.id}`}
                      className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] text-[#4338CA] hover:bg-[#E0E7FF] px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap"
                      title="Предложить сотрудника на смену отеля"
                    >
                      <Send className="w-3 h-3" />
                      На смену
                    </Link>
                    <button
                      type="button"
                      onClick={() => openEditWorker(w)}
                      className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.06] transition-colors"
                      title="Редактировать карточку"
                      aria-label={`Редактировать ${w.name}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <ConfirmForm
                      action={removeAgencyWorker}
                      confirmMessage={`Удалить сотрудника «${w.name}» из базы агентства?`}
                      hiddenFields={{ workerId: w.id }}
                      onConfirmed={markSubmitting}
                      buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                      pendingLabel="…"
                      buttonClassName="p-1.5 rounded-full text-black/35 hover:text-[#BE123C] hover:bg-[#FFF1F2] transition-colors"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="md:hidden space-y-3">
            {filteredWorkers.map((w) => (
              <div
                key={w.id}
                onClick={() => openEditWorker(w)}
                className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                      {w.initials}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/worker/${w.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-medium text-sm text-[#111111] hover:text-[#4F46E5] hover:underline truncate"
                          title="Открыть полную анкету сотрудника"
                        >
                          {w.name}
                        </Link>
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
                  {w.avgRating !== null && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedWorker(w);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 ${ratingBadgeClass(w.avgRating)}`}
                    >
                      <Star className="w-3 h-3 fill-current" />
                      {w.avgRating.toFixed(1)}
                    </button>
                  )}
                </div>

                {(w.homeAddress || w.city) && (
                  <div className="flex items-center gap-1.5 text-xs font-light text-black/60 truncate">
                    <MapPin className="w-3.5 h-3.5 text-[#5250F7] shrink-0" />
                    <span className="truncate">{w.homeAddress || w.city}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-light text-black/60 truncate">
                    {w.positions.length > 0 ? w.positions.join(" · ") : "Должность не указана"}
                  </span>
                  <SbStatusBadge state={w.sbState} size="xs" />
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-black/[0.05]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <DocChip active={w.hasMedBook} label="ЛМК" small />
                    <DocChip active={w.hasInn} label="ИНН" small />
                    {(w.npdStatus === "ACTIVE" || w.hasJump) && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                        {w.hasJump ? "Jump" : "НПД"}
                      </span>
                    )}
                  </div>
                  <div
                    className="flex items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-xs font-medium text-[#111111] tabular-nums">
                      {w.shiftsCount} смен
                    </span>
                    <Link
                      href={`/agency/shifts?workerId=${w.id}`}
                      className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] text-[#4338CA] px-2.5 py-1 text-[11px] font-medium"
                    >
                      <Send className="w-3 h-3" />
                      На смену
                    </Link>
                    <button
                      type="button"
                      onClick={() => openEditWorker(w)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-[11px] font-medium text-[#111111]"
                    >
                      <Pencil className="w-3 h-3" />
                      Изм.
                    </button>
                    <ConfirmForm
                      action={removeAgencyWorker}
                      confirmMessage={`Удалить сотрудника «${w.name}» из базы агентства?`}
                      hiddenFields={{ workerId: w.id }}
                      onConfirmed={markSubmitting}
                      buttonLabel={<Trash2 className="w-3.5 h-3.5" />}
                      pendingLabel="…"
                      buttonClassName="p-1.5 rounded-full text-black/40 hover:text-[#BE123C]"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <PendingConsentModal
        pending={selectedPending}
        onClose={() => setSelectedPending(null)}
        onSubmitting={markSubmitting}
      />

      <WorkerFeedbackModal
        worker={selectedWorker}
        onClose={() => setSelectedWorker(null)}
        onEdit={openEditWorker}
      />

      <WorkerEditorModal
        open={editorOpen}
        editingWorker={editingWorker}
        positions={positions}
        canSendInvites={canSendInvites}
        userEmail={userEmail}
        hasSyntheticEmail={hasSyntheticEmail}
        modalError={modalError}
        onClearModalError={() => setModalError(undefined)}
        onClose={() => {
          setModalError(undefined);
          setEditorOpen(false);
          setEditingWorkerId(null);
        }}
        onSubmitting={markSubmitting}
      />
    </div>
  );
}

function DocChip({
  active,
  label,
  small = false,
}: {
  active: boolean;
  label: string;
  small?: boolean;
}) {
  return (
    <span
      className={`px-2 py-0.5 rounded font-medium ${small ? "text-[10px]" : "text-[11px]"} ${
        active ? "bg-[#ECFCCB] text-[#3F6212]" : "bg-black/[0.05] text-black/40"
      }`}
    >
      {label}
    </span>
  );
}
