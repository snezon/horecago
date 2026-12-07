"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  MapPin,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  addAgencyWorker,
  deleteAgencyInvite,
  remindPendingWorker,
  removeAgencyWorker,
  updateAgencyWorker,
} from "../shifts/actions";
import { sendWorkerInvites } from "../actions";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { WorkerLookupBar } from "@/app/_components/WorkerLookupBar";
import { DocumentScannerButton } from "@/app/_components/DocumentScannerButton";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { formatRuPhone } from "@/app/_components/PhoneInput";
import type { WorkerLookupResult } from "@/lib/domain/worker-lookup";
import type { ScannedDocumentFields } from "@/lib/domain/document-ocr";

function formatPassportFull(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 4) return digits;
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}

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
  homeAddress: string | null;
  homeLat: number | null;
  homeLng: number | null;
  metro: string | null;
  birthDate: string | null;
  inn: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  medBookNumber: string | null;
  primaryPositionId: number | null;
  skillIds: number[];
  positions: string[];
  hasMedBook: boolean;
  hasInn: boolean;
  hasPassport: boolean;
  npdStatus: string | null;
  hasJump: boolean;
  sbState: "APPROVED" | "REVISION" | "PENDING" | "BLOCKED" | "NONE";
  isTop: boolean;
  sbHotelsLabel: string | null;
  clearances: {
    orgName: string;
    sbStatus: string;
    sbReason: string | null;
    listStatus: string;
  }[];
  shiftsCount: number;
  avgRating: number | null;
  ratingsCount: number;
  noShows: number;
  lateCount: number;
  feedback: WorkerFeedbackItem[];
}

export interface PendingRepresentationRow {
  id: string;
  workerId: string;
  name: string;
  initials: string;
  maskedPhone: string | null;
  createdAtLabel: string;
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
  pendingRequests: PendingRepresentationRow[];
  invites: AgencyInviteRow[];
  positions: { id: number; name: string }[];
  initialTab?: "all" | "invited";
  renderedAt?: number;
  bannerOk?: string;
  bannerError?: string;
}

type TabKey = "all" | "top" | "invited";
type SortKey = "rating" | "shifts" | "name";

function sbPill(state: AgencyWorkerRow["sbState"]) {
  if (state === "APPROVED") {
    return { label: "Допущен СБ", cls: "bg-[#A3D133] text-[#1A2E05]" };
  }
  if (state === "REVISION") {
    return { label: "Доработка СБ", cls: "bg-[#FEF3C7] text-[#92400E]" };
  }
  if (state === "BLOCKED") {
    return { label: "Не допущен", cls: "bg-[#FBCFE8] text-[#9D174D]" };
  }
  if (state === "PENDING") {
    return { label: "На проверке СБ", cls: "bg-[#FEF3C7] text-[#92400E]" };
  }
  return { label: "Не проверялся", cls: "bg-black/[0.06] text-black/60" };
}

function ratingBadgeStyle(rating: number): string {
  if (rating >= 4.5) return "bg-[#ECFCCB] text-[#3F6212]";
  if (rating >= 3.5) return "bg-[#FEF3C7] text-[#92400E]";
  return "bg-[#FBCFE8] text-[#9D174D]";
}

export function AgencyWorkersBoard({
  agencyName,
  workers,
  pendingRequests,
  invites,
  positions,
  initialTab,
  renderedAt,
  bannerOk,
  bannerError,
}: Props) {
  const [tab, setTab] = useState<TabKey>(initialTab ?? "all");
  const [query, setQuery] = useState("");
  const [posFilter, setPosFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("rating");
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"quick" | "invite">("quick");
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [selectedWorker, setSelectedWorker] = useState<AgencyWorkerRow | null>(null);
  const [selectedPending, setSelectedPending] = useState<PendingRepresentationRow | null>(null);
  const submittingRef = useRef(false);

  // Контролируемые поля модалки добавления сотрудника (для автоподтягивания из Jump/ФНС/БД)
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formInn, setFormInn] = useState("");
  const [formBirthDate, setFormBirthDate] = useState("");
  const [formCity, setFormCity] = useState("Москва");
  const [formHomeAddress, setFormHomeAddress] = useState("");
  const [formHomeLat, setFormHomeLat] = useState<number | null>(null);
  const [formHomeLng, setFormHomeLng] = useState<number | null>(null);
  const [formMetro, setFormMetro] = useState("");
  const [formPositionIds, setFormPositionIds] = useState<number[]>([]);
  const [formPassportFull, setFormPassportFull] = useState("");
  const [formMedBookNumber, setFormMedBookNumber] = useState("");
  const [formHasMedBook, setFormHasMedBook] = useState(true);
  const [formNpdStatus, setFormNpdStatus] = useState("");
  const [formJumpId, setFormJumpId] = useState("");
  const [justScanned, setJustScanned] = useState<Record<string, boolean>>({});

  const togglePositionId = (id: number) => {
    setFormPositionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const resetAddForm = () => {
    setEditingWorkerId(null);
    setFormName("");
    setFormPhone("");
    setFormEmail("");
    setFormInn("");
    setFormBirthDate("");
    setFormCity("Москва");
    setFormHomeAddress("");
    setFormHomeLat(null);
    setFormHomeLng(null);
    setFormMetro("");
    setFormPositionIds([]);
    setFormPassportFull("");
    setFormMedBookNumber("");
    setFormHasMedBook(true);
    setFormNpdStatus("");
    setFormJumpId("");
  };

  const openEditWorker = (w: AgencyWorkerRow) => {
    setEditingWorkerId(w.id);
    setAddMode("quick");
    setFormName(w.name);
    setFormPhone(w.phone ? formatRuPhone(w.phone) : "");
    setFormEmail(w.email.endsWith("@agency.horecago.local") ? "" : w.email);
    setFormInn(w.inn ?? "");
    setFormBirthDate(w.birthDate ?? "");
    setFormCity(w.city ?? "Москва");
    setFormHomeAddress(w.homeAddress ?? "");
    setFormHomeLat(w.homeLat ?? null);
    setFormHomeLng(w.homeLng ?? null);
    setFormMetro(w.metro ?? "");
    setFormPositionIds(
      w.skillIds.length > 0
        ? w.skillIds
        : w.primaryPositionId
          ? [w.primaryPositionId]
          : [],
    );
    setFormPassportFull(
      formatPassportFull(`${w.passportSeries ?? ""}${w.passportNumber ?? ""}`),
    );
    setFormMedBookNumber(w.medBookNumber ?? "");
    setFormHasMedBook(w.hasMedBook);
    setFormNpdStatus(w.npdStatus ?? "");
    setFormJumpId("");
    setAddOpen(true);
  };

  const applyLookup = (res: WorkerLookupResult) => {
    const f = res.fields;
    if (f.name) setFormName(f.name);
    if (f.phone) setFormPhone(formatRuPhone(f.phone));
    if (f.inn) setFormInn(f.inn);
    if (f.birthDate) setFormBirthDate(f.birthDate);
    if (f.city) setFormCity(f.city);
    if (f.homeAddress) setFormHomeAddress(f.homeAddress);
    if (f.homeLat !== null) setFormHomeLat(f.homeLat);
    if (f.homeLng !== null) setFormHomeLng(f.homeLng);
    if (f.metro) setFormMetro(f.metro);
    if (f.positionId) {
      setFormPositionIds((prev) =>
        prev.includes(f.positionId!) ? prev : [...prev, f.positionId!],
      );
    }
    if (f.passportSeries || f.passportNumber) {
      setFormPassportFull(
        formatPassportFull(`${f.passportSeries ?? ""}${f.passportNumber ?? ""}`),
      );
    }
    if (f.medBookNumber) setFormMedBookNumber(f.medBookNumber);
    if (f.hasMedBook !== null) setFormHasMedBook(f.hasMedBook);
    if (f.npdStatus && f.npdStatus !== "UNKNOWN") setFormNpdStatus(f.npdStatus);
    if (f.jumpContractorId) setFormJumpId(f.jumpContractorId);
  };

  const applyScannedDoc = (f: ScannedDocumentFields) => {
    const filled: Record<string, boolean> = {};
    if (f.fullName) {
      setFormName(f.fullName);
      filled.name = true;
    }
    if (f.birthDate) {
      setFormBirthDate(f.birthDate);
      filled.birthDate = true;
    }
    if (f.passportSeries || f.passportNumber) {
      setFormPassportFull(
        formatPassportFull(`${f.passportSeries ?? ""}${f.passportNumber ?? ""}`),
      );
      filled.passport = true;
    }
    if (f.medBookNumber) {
      setFormMedBookNumber(f.medBookNumber);
      setFormHasMedBook(true);
      filled.medBook = true;
    }
    if (f.inn) {
      setFormInn(f.inn);
      filled.inn = true;
    }
    if (f.homeAddress) {
      setFormHomeAddress(f.homeAddress);
      filled.address = true;
    }
    setJustScanned(filled);
    setTimeout(() => setJustScanned({}), 4000);
  };

  useEffect(() => {
    if (submittingRef.current) {
      submittingRef.current = false;
      if (!bannerError) {
        setAddOpen(false);
        setEditingWorkerId(null);
        setSelectedPending(null);
      }
    }
    if (initialTab) {
      setTab(initialTab);
    }
  }, [renderedAt, initialTab, bannerError]);

  useEffect(() => {
    if (!addOpen && !selectedWorker && !selectedPending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAddOpen(false);
        setSelectedWorker(null);
        setSelectedPending(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, selectedWorker, selectedPending]);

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
            Ваша база персонала, отправленные приглашения, допуски и рейтинги от отелей.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetAddForm();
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
              { key: "all", label: "База агентства", count: counts.all },
              { key: "invited", label: "Приглашения и запросы", count: counts.invited },
              { key: "top", label: "Топ-рейтинг", count: counts.top },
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
              <option value="rating">По рейтингу ↓</option>
              <option value="shifts">По сменам ↓</option>
              <option value="name">По имени А–Я</option>
            </select>
          </div>
        )}
      </div>

      {/* Вкладка «Приглашения и запросы» — ТОЛЬКО сотрудники, которых пригласило это агентство */}
      {tab === "invited" ? (
        pendingRequests.length === 0 && invites.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
            <p className="text-base font-medium text-[#111111] mb-1">
              Приглашений и запросов пока нет
            </p>
            <p className="text-sm font-light text-black/50 max-w-md mx-auto">
              Здесь отображаются только сотрудники, которым вы отправили приглашение по email или запрос на подтверждение доступа (152-ФЗ).
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {pendingRequests.length > 0 && (
              <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
                <div className="grid grid-cols-[1.6fr_1fr_1fr_auto] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                  <span>Сотрудник (уже есть в Horeca.tech)</span>
                  <span>Запрос отправлен</span>
                  <span>Статус</span>
                  <span className="text-right">Действие</span>
                </div>
                <div className="divide-y divide-black/[0.05]">
                  {pendingRequests.map((req) => (
                    <div
                      key={req.id}
                      onClick={() => setSelectedPending(req)}
                      className="grid grid-cols-1 md:grid-cols-[1.6fr_1fr_1fr_auto] gap-3 items-center px-5 py-3.5 text-sm hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                          {req.initials}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-[#111111] hover:text-[#4F46E5] transition-colors truncate">
                            {req.name}
                          </div>
                          {req.maskedPhone && (
                            <div className="text-xs font-light text-black/50">{req.maskedPhone}</div>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-light text-black/50">{req.createdAtLabel}</span>
                      <div>
                        <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FEF3C7] text-[#92400E]">
                          Ждёт согласия сотрудника
                        </span>
                      </div>
                      <div
                        className="flex items-center justify-end gap-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <form
                          action={remindPendingWorker}
                          onSubmit={() => {
                            submittingRef.current = true;
                          }}
                        >
                          <input type="hidden" name="workerId" value={req.workerId} />
                          <button
                            type="submit"
                            className="text-xs font-medium text-[#4F46E5] hover:text-[#3730A3] transition-colors"
                          >
                            Напомнить
                          </button>
                        </form>
                        <form
                          action={removeAgencyWorker}
                          onSubmit={(e) => {
                            if (!confirm(`Удалить запрос для «${req.name}»?`)) {
                              e.preventDefault();
                              return;
                            }
                            submittingRef.current = true;
                          }}
                        >
                          <input type="hidden" name="workerId" value={req.workerId} />
                          <button
                            type="submit"
                            className="inline-flex items-center gap-1 text-xs text-black/45 hover:text-[#BE123C] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Удалить
                          </button>
                        </form>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {invites.length > 0 && (
              <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
                <div className="grid grid-cols-[1.5fr_0.9fr_0.9fr_auto] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                  <span>Email-приглашение</span>
                  <span>Отправлено</span>
                  <span>Статус</span>
                  <span className="text-right">Действие</span>
                </div>
                <div className="divide-y divide-black/[0.05]">
                  {invites.map((inv) => (
                    <div
                      key={inv.id}
                      className="grid grid-cols-[1.5fr_0.9fr_0.9fr_auto] gap-3 items-center px-5 py-3.5 text-sm"
                    >
                      <span className="font-medium text-[#111111] truncate">{inv.email}</span>
                      <span className="text-xs font-light text-black/50">{inv.createdAtLabel}</span>
                      <div>
                        <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FEF3C7] text-[#92400E]">
                          {inv.status === "ACCEPTED"
                            ? "Принято"
                            : inv.status === "EXPIRED"
                              ? "Просрочено"
                              : "Ожидает"}
                        </span>
                      </div>
                      <div className="text-right">
                        <form
                          action={deleteAgencyInvite}
                          onSubmit={(e) => {
                            if (!confirm(`Удалить приглашение для ${inv.email}?`)) {
                              e.preventDefault();
                              return;
                            }
                            submittingRef.current = true;
                          }}
                        >
                          <input type="hidden" name="inviteId" value={inv.id} />
                          <button
                            type="submit"
                            className="inline-flex items-center gap-1 text-xs text-black/45 hover:text-[#BE123C] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Удалить
                          </button>
                        </form>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      ) : filteredWorkers.length === 0 ? (
        <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
          <p className="text-base font-medium text-[#111111] mb-1">
            {workers.length === 0 ? "В базе агентства пока нет сотрудников" : "Никто не найден по фильтру"}
          </p>
          <p className="text-sm font-light text-black/50 max-w-md mx-auto">
            {workers.length === 0
              ? "Нажмите «Добавить сотрудника» выше — можно быстро завести карточку по фото паспорта и медкнижки или отправить приглашение на email."
              : "Попробуйте изменить поисковый запрос или сбросить фильтр по должностям."}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop таблица сотрудников с адресом, Jump/НПД и рейтингом */}
          <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="grid grid-cols-[1.8fr_0.95fr_1.1fr_0.9fr_1fr_0.8fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Сотрудник и адрес</span>
              <span>Должности</span>
              <span>Документы · Jump</span>
              <span>Допуск</span>
              <span>Рейтинг и отзывы</span>
              <span className="text-right">Смены</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {filteredWorkers.map((w) => {
                const sb = sbPill(w.sbState);
                return (
                  <div
                    key={w.id}
                    onClick={() => openEditWorker(w)}
                    className="grid grid-cols-[1.8fr_0.95fr_1.1fr_0.9fr_1fr_0.8fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors cursor-pointer"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditWorker(w);
                      }}
                      className="flex items-center gap-3 min-w-0 text-left group"
                      title="Открыть и редактировать карточку сотрудника"
                    >
                      <div className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                        {w.initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-sm text-[#111111] group-hover:text-[#4F46E5] transition-colors truncate">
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
                        {(w.homeAddress || w.city) && (
                          <div className="flex items-center gap-1 text-[11px] font-light text-black/55 truncate mt-0.5">
                            <MapPin className="w-3 h-3 text-[#5250F7]/75 shrink-0" />
                            <span className="truncate">{w.homeAddress || w.city}</span>
                          </div>
                        )}
                      </div>
                    </button>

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
                      {(w.npdStatus === "ACTIVE" || w.hasJump) && (
                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                          {w.hasJump ? "Jump" : "НПД"}
                        </span>
                      )}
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

                    {/* Выделенная колонка рейтинга */}
                    <div onClick={(e) => e.stopPropagation()}>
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

                    <div
                      className="flex items-center justify-end gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="tabular-nums text-sm font-medium text-[#111111] mr-1">
                        {w.shiftsCount}
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditWorker(w)}
                        className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.06] transition-colors"
                        title="Редактировать карточку и документы"
                        aria-label={`Редактировать ${w.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <form
                        action={removeAgencyWorker}
                        onSubmit={(e) => {
                          if (!confirm(`Удалить сотрудника «${w.name}» из базы агентства?`)) {
                            e.preventDefault();
                            return;
                          }
                          submittingRef.current = true;
                        }}
                      >
                        <input type="hidden" name="workerId" value={w.id} />
                        <button
                          type="submit"
                          className="p-1.5 rounded-full text-black/35 hover:text-[#BE123C] hover:bg-[#FFF1F2] transition-colors"
                          title="Удалить сотрудника из базы"
                          aria-label={`Удалить ${w.name} из базы`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </form>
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
                  onClick={() => openEditWorker(w)}
                  className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openEditWorker(w)}
                      className="flex items-center gap-2.5 min-w-0 text-left"
                    >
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
                    </button>
                    {w.avgRating !== null ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedWorker(w);
                        }}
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
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${sb.cls}`}>
                      {sb.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-black/[0.05]">
                    <div className="flex items-center gap-1.5 flex-wrap">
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
                      <button
                        type="button"
                        onClick={() => openEditWorker(w)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-[11px] font-medium text-[#111111]"
                      >
                        <Pencil className="w-3 h-3" />
                        Изм.
                      </button>
                      <form
                        action={removeAgencyWorker}
                        onSubmit={(e) => {
                          if (!confirm(`Удалить сотрудника «${w.name}» из базы агентства?`)) {
                            e.preventDefault();
                            return;
                          }
                          submittingRef.current = true;
                        }}
                      >
                        <input type="hidden" name="workerId" value={w.id} />
                        <button
                          type="submit"
                          className="p-1.5 rounded-full text-black/40 hover:text-[#BE123C]"
                          title="Удалить из базы"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Модалка информации по запросу, ожидающему согласия сотрудника (152-ФЗ) */}
      {selectedPending &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setSelectedPending(null)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-md rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#EEF2FF] text-[#4338CA] text-sm font-semibold flex items-center justify-center shrink-0">
                    {selectedPending.initials}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-medium text-[#111111] truncate">
                      {selectedPending.name}
                    </h2>
                    {selectedPending.maskedPhone && (
                      <p className="text-xs font-light text-black/55">
                        {selectedPending.maskedPhone}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPending(null)}
                  className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05]"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl bg-[#FEF3C7]/60 border border-[#F59E0B]/20 px-4 py-3 text-xs text-[#78350F] leading-relaxed space-y-1.5">
                <div className="font-medium">Ждёт согласия сотрудника (152-ФЗ)</div>
                <p>
                  Этот человек уже зарегистрирован в Horeca.tech. По закону о персональных данных
                  его карточка, паспорт и редактирование откроются в «Базе агентства», как только он
                  подтвердит запрос в своём личном кабинете (раздел «Профиль»).
                </p>
              </div>

              <div className="text-xs font-light text-black/50">
                Запрос отправлен: <span className="text-[#111111]">{selectedPending.createdAtLabel}</span>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-black/[0.06]">
                <form
                  action={removeAgencyWorker}
                  onSubmit={() => {
                    submittingRef.current = true;
                  }}
                >
                  <input type="hidden" name="workerId" value={selectedPending.workerId} />
                  <button
                    type="submit"
                    className="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-black/65 hover:text-[#BE123C] hover:border-[#BE123C]/30 transition-colors"
                  >
                    Отменить запрос
                  </button>
                </form>
                <form
                  action={remindPendingWorker}
                  onSubmit={() => {
                    submittingRef.current = true;
                  }}
                >
                  <input type="hidden" name="workerId" value={selectedPending.workerId} />
                  <SubmitButton className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55">
                    <Mail className="w-3.5 h-3.5" />
                    Напомнить сотруднику
                  </SubmitButton>
                </form>
              </div>
            </div>
          </div>,
          document.body,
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
              <div className="pt-2 border-t border-black/[0.06] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const w = selectedWorker;
                    setSelectedWorker(null);
                    openEditWorker(w);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Редактировать карточку
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Модалка добавления сотрудника с Jump/ФНС автоподтягиванием и адресом */}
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
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#111111]">
                    {editingWorkerId ? "Редактировать сотрудника" : "Добавить сотрудника"}
                  </h2>
                  <p className="text-xs font-light text-black/55 mt-1">
                    {editingWorkerId
                      ? "Обновите контакты, должности, адрес проживания, паспорт, ИНН или медкнижку."
                      : "Добавьте сотрудника в базу по фото паспорта/медкнижки или отправьте приглашение на email."}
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

              {!editingWorkerId && (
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
                    Добавить в базу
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
              )}

              {addMode === "quick" || editingWorkerId ? (
                <>
                <form
                  action={editingWorkerId ? updateAgencyWorker : addAgencyWorker}
                  onSubmit={() => {
                    submittingRef.current = true;
                  }}
                  className="space-y-4"
                >
                  {editingWorkerId && (
                    <input type="hidden" name="workerId" value={editingWorkerId} />
                  )}
                  <input type="hidden" name="npdStatus" value={formNpdStatus} />
                  <input type="hidden" name="jumpContractorId" value={formJumpId} />
                  <input type="hidden" name="metro" value={formMetro} />
                  <input type="hidden" name="positionsSubmitted" value="1" />
                  {formPositionIds.map((pid) => (
                    <input key={pid} type="hidden" name="positionIds" value={String(pid)} />
                  ))}
                  <input
                    type="hidden"
                    name="passportSeries"
                    value={formPassportFull.replace(/\D/g, "").slice(0, 4)}
                  />
                  <input
                    type="hidden"
                    name="passportNumber"
                    value={formPassportFull.replace(/\D/g, "").slice(4, 10)}
                  />

                  {editingWorker && (
                    <div className="rounded-2xl bg-[#FAFAFB] border border-black/[0.07] p-3.5 space-y-2">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                        Допуск СБ по отелям
                      </div>
                      {editingWorker.clearances.length === 0 ? (
                        <div className="text-xs font-light text-black/55">
                          Ещё не проходил проверку СБ. Статус появится автоматически после подачи на смену в отель.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {editingWorker.clearances.map((c, idx) => {
                            const state: AgencyWorkerRow["sbState"] =
                              c.sbStatus === "REJECTED" || c.listStatus === "BLACKLIST"
                                ? "BLOCKED"
                                : c.sbStatus === "REVISION"
                                  ? "REVISION"
                                  : c.sbStatus === "APPROVED"
                                    ? "APPROVED"
                                    : "PENDING";
                            const pill = sbPill(state);
                            return (
                              <div
                                key={`${c.orgName}-${idx}`}
                                className="rounded-xl bg-white border border-black/[0.06] px-3 py-2 space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-medium text-[#111111] truncate">
                                    {c.orgName}
                                  </span>
                                  <span
                                    className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${pill.cls}`}
                                  >
                                    {pill.label}
                                  </span>
                                </div>
                                {c.sbReason && (c.sbStatus === "REVISION" || c.sbStatus === "REJECTED") && (
                                  <div className="text-[11px] text-black/65">
                                    <span className="font-medium">Причина:</span> {c.sbReason}
                                    {c.sbStatus === "REVISION" && (
                                      <span className="text-black/45"> — исправьте и подайте повторно</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 1. Скан паспорта / медкнижки */}
                  <DocumentScannerButton onScanned={applyScannedDoc} />

                  {/* 2. Данные из документов (сразу под сканом — мгновенно видно, что подставилось) */}
                  <div className="space-y-3">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                      1. Паспорт и медкнижка
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1">ФИО *</label>
                      <input
                        name="name"
                        required
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder="Иванов Алексей Сергеевич"
                        className={`input !text-sm transition-all ${
                          justScanned.name ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                        }`}
                      />
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1">
                          Паспорт (серия и номер)
                        </label>
                        <input
                          inputMode="numeric"
                          maxLength={11}
                          value={formPassportFull}
                          onChange={(e) => setFormPassportFull(formatPassportFull(e.target.value))}
                          placeholder="4512 123456"
                          className={`input !text-sm transition-all ${
                            justScanned.passport ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1">
                          Дата рождения
                        </label>
                        <input
                          name="birthDate"
                          type="date"
                          value={formBirthDate}
                          onChange={(e) => setFormBirthDate(e.target.value)}
                          className={`input !text-sm transition-all ${
                            justScanned.birthDate ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                          }`}
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1">
                          № медкнижки (ЛМК)
                        </label>
                        <input
                          name="medBookNumber"
                          value={formMedBookNumber}
                          onChange={(e) => setFormMedBookNumber(e.target.value)}
                          placeholder="Номер бланка"
                          className={`input !text-sm transition-all ${
                            justScanned.medBook ? "!border-[#65A30D] !bg-[#ECFCCB]/35" : ""
                          }`}
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs text-black/75 pb-2.5 cursor-pointer whitespace-nowrap">
                        <input
                          type="checkbox"
                          name="hasMedBook"
                          checked={formHasMedBook}
                          onChange={(e) => setFormHasMedBook(e.target.checked)}
                        />
                        Медкнижка действует
                      </label>
                    </div>
                  </div>

                  {/* 3. Проверка ИНН и самозанятости (НПД) */}
                  <div className="space-y-2 pt-2 border-t border-black/[0.06]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                        2. ИНН и статус самозанятого (НПД)
                      </span>
                      {formNpdStatus === "ACTIVE" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#ECFCCB] text-[#3F6212]">
                          НПД активен
                        </span>
                      )}
                    </div>
                    <WorkerLookupBar
                      inn={formInn}
                      phone={formPhone}
                      onInnChange={setFormInn}
                      onLookupResult={applyLookup}
                      innOnly
                    />
                  </div>

                  {/* 4. Контакты и адрес проживания */}
                  <div className="space-y-3 pt-2 border-t border-black/[0.06]">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                      3. Контакты и проживание
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1">
                          Телефон *
                        </label>
                        <input
                          name="phone"
                          type="tel"
                          inputMode="tel"
                          required
                          value={formPhone}
                          onChange={(e) => setFormPhone(formatRuPhone(e.target.value))}
                          placeholder="+7 (926) 000-00-00"
                          className="input !text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-black/65 mb-1">
                          Email (для письма и согласия ПДн)
                        </label>
                        <input
                          name="email"
                          type="email"
                          value={formEmail}
                          onChange={(e) => setFormEmail(e.target.value)}
                          placeholder="ivan@example.com"
                          className="input !text-sm"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1">Город</label>
                      <input
                        name="city"
                        value={formCity}
                        onChange={(e) => setFormCity(e.target.value)}
                        className="input !text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-black/65 mb-1">
                        Адрес места жительства (для подбора ближайших смен)
                      </label>
                      <AddressAutocomplete
                        city={formCity}
                        value={formHomeAddress}
                        lat={formHomeLat}
                        lng={formHomeLng}
                        onSelectAddress={(item) => {
                          setFormHomeAddress(item.address);
                          if (item.city) setFormCity(item.city);
                          if (item.metro) setFormMetro(item.metro);
                          setFormHomeLat(item.lat);
                          setFormHomeLng(item.lng);
                        }}
                      />
                    </div>
                  </div>

                  {/* 5. Должности (мультивыбор) */}
                  <div className="space-y-2 pt-2 border-t border-black/[0.06]">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
                      4. Должности (можно выбрать несколько)
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 rounded-2xl bg-[#F4F4F5]/70 border border-black/[0.06]">
                      {positions.map((p) => {
                        const active = formPositionIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePositionId(p.id)}
                            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                              active
                                ? "bg-[#111111] text-white border-[#111111]"
                                : "bg-white text-black/70 border-black/[0.1] hover:border-black/30"
                            }`}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SubmitButton className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55">
                    <UserPlus className="w-4 h-4" />
                    {editingWorkerId ? "Сохранить изменения" : "Сохранить сотрудника"}
                  </SubmitButton>
                </form>

                {editingWorkerId && (
                  <form
                    action={removeAgencyWorker}
                    onSubmit={(e) => {
                      if (!confirm(`Удалить сотрудника «${formName || "сотрудника"}» из базы агентства?`)) {
                        e.preventDefault();
                        return;
                      }
                      submittingRef.current = true;
                    }}
                    className="pt-2 border-t border-black/[0.06]"
                  >
                    <input type="hidden" name="workerId" value={editingWorkerId} />
                    <button
                      type="submit"
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[#BE123C]/25 text-[#BE123C] hover:bg-[#FFF1F2] py-2 text-xs font-medium transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Удалить сотрудника из базы
                    </button>
                  </form>
                )}
                </>
              ) : (
                <form
                  action={sendWorkerInvites}
                  onSubmit={() => {
                    submittingRef.current = true;
                  }}
                  className="space-y-4"
                >
                  <div className="rounded-2xl bg-[#EEF2FF]/70 border border-[#4F46E5]/15 px-3.5 py-3 text-xs text-[#111111] leading-relaxed">
                    Отправьте приглашение — сотрудник самостоятельно заполнит ФИО, телефон, должности, паспорт, медкнижку и подтвердит согласие на работу с вашим агентством (152-ФЗ).
                  </div>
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
                  <SubmitButton className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55">
                    <Mail className="w-4 h-4" />
                    Отправить приглашения
                  </SubmitButton>
                </form>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
