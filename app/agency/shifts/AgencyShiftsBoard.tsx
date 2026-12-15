"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  MapPin,
  Star,
  Loader2,
  Check,
  ArrowRight,
  UserPlus,
} from "lucide-react";
import {
  DAY_NAMES_SHORT,
  addDays,
  formatRub,
  startOfWeekMonday,
  timeRangeShort,
  ymdKey,
} from "@/lib/datetime";
import { submitAgencyCandidate } from "./actions";
import { CreateAgencyShiftModal } from "./CreateAgencyShiftModal";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { WorkerLookupBar } from "@/app/_components/WorkerLookupBar";
import { DocumentScannerButton } from "@/app/_components/DocumentScannerButton";
import { SubmitButton } from "@/app/_components/SubmitButton";
import type { WorkerLookupResult } from "@/lib/domain/worker-lookup";
import type { ScannedDocumentFields } from "@/lib/domain/document-ocr";
import type { RecommendedCandidate } from "@/lib/domain/geo-matching";

export interface AgencyShiftAppItem {
  id: string;
  workerId: string;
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
  isPartner: boolean;
  address: string;
  city: string;
  positionId: number;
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
  matchingWorkersCount: number;
  myApplications: AgencyShiftAppItem[];
}

export interface AgencyHotelOption {
  id: string;
  name: string;
  isPartner?: boolean;
  departments: { id: string; name: string }[];
}

export interface AgencyWorkerOption {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  homeAddress: string | null;
  hasMedBook: boolean;
  hasInn: boolean;
  positionIds: number[];
  positions: string[];
  busyIntervals: Array<{ shiftId: string; startMs: number; endMs: number }>;
}

function isWorkerBusyForShift(
  worker: AgencyWorkerOption,
  shift: { id: string; shiftStartIso: string; shiftEndIso: string } | null,
): boolean {
  if (!shift) return false;
  const startMs = new Date(shift.shiftStartIso).getTime();
  const endMs = new Date(shift.shiftEndIso).getTime();
  return worker.busyIntervals.some(
    (b) => b.shiftId !== shift.id && b.startMs < endMs && startMs < b.endMs,
  );
}

export interface PositionOption {
  id: number;
  name: string;
}

export interface RequisitesStatusProp {
  ready: boolean;
  missing: string[];
  summary: string | null;
}

interface Props {
  agencyName: string;
  shifts: AgencyShiftItem[];
  hotels: AgencyHotelOption[];
  partnerHotels: AgencyHotelOption[];
  workers: AgencyWorkerOption[];
  positions: PositionOption[];
  requisitesStatus: RequisitesStatusProp;
  initialShiftId?: string;
  preselectWorkerId?: string;
  nowIso: string;
  renderedAt?: number;
  bannerOk?: string;
  bannerError?: string;
}

type TabKey = "active" | "in_progress" | "completed";
type ViewMode = "table" | "schedule";

function shiftStatusMeta(s: AgencyShiftItem): {
  label: string;
  className: string;
  dotColor: string;
} {
  const myHired = s.myApplications.filter((a) => a.status === "HIRED");
  const myPending = s.myApplications.filter((a) => a.status === "PENDING");
  const checkedIn = myHired.filter((a) => a.checkedInAtIso && !a.checkedOutAtIso).length;

  if (s.status === "CANCELLED") {
    return {
      label: "Отменена",
      className: "bg-black/[0.06] text-black/50",
      dotColor: "bg-black/25",
    };
  }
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
  partnerHotels,
  workers,
  positions,
  requisitesStatus,
  initialShiftId,
  preselectWorkerId,
  nowIso,
  renderedAt,
  bannerOk,
  bannerError,
}: Props) {
  const [tab, setTab] = useState<TabKey>(() => {
    if (initialShiftId) {
      const target = shifts.find((s) => s.id === initialShiftId);
      if (target) return target.bucket;
    }
    if (shifts.some((s) => s.bucket === "active")) return "active";
    if (shifts.some((s) => s.bucket === "in_progress")) return "in_progress";
    return "active";
  });
  const [view, setView] = useState<ViewMode>("table");
  const [hotelFilter, setHotelFilter] = useState<string>("ALL");
  const [weekOffset, setWeekOffset] = useState<number>(0);

  // Модалки: подача кандидата / просмотр состава / создание смены
  const [assignShiftId, setAssignShiftId] = useState<string | null>(() => {
    if (initialShiftId && shifts.some((s) => s.id === initialShiftId)) {
      return initialShiftId;
    }
    return null;
  });
  const [pinnedWorkerId, setPinnedWorkerId] = useState<string | null>(preselectWorkerId ?? null);
  const pinnedWorker = useMemo(
    () => (pinnedWorkerId ? workers.find((w) => w.id === pinnedWorkerId) ?? null : null),
    [pinnedWorkerId, workers],
  );
  const assignShift = useMemo(
    () => (assignShiftId ? shifts.find((s) => s.id === assignShiftId) ?? null : null),
    [shifts, assignShiftId],
  );
  const submittingRef = useRef(false);
  const [errorSourceModal, setErrorSourceModal] = useState<"assign" | "create" | null>(null);
  const [candidateMode, setCandidateMode] = useState<"agency" | "self_reg" | "quick">("agency");
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);
  const [recsLoading, setRecsLoading] = useState(false);
  const [agencyRecs, setAgencyRecs] = useState<RecommendedCandidate[]>([]);
  const [selfRegRecs, setSelfRegRecs] = useState<RecommendedCandidate[]>([]);
  const [candidateSearch, setCandidateSearch] = useState("");

  // Поля быстрого добавления нового сотрудника (с автоподтягиванием Jump/ФНС и адресом)
  const [quickName, setQuickName] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickInn, setQuickInn] = useState("");
  const [quickBirthDate, setQuickBirthDate] = useState("");
  const [quickPassportSeries, setQuickPassportSeries] = useState("");
  const [quickPassportNumber, setQuickPassportNumber] = useState("");
  const [quickMedBook, setQuickMedBook] = useState("");
  const [quickHomeAddress, setQuickHomeAddress] = useState("");
  const [quickHomeLat, setQuickHomeLat] = useState<number | null>(null);
  const [quickHomeLng, setQuickHomeLng] = useState<number | null>(null);
  const [quickNpdStatus, setQuickNpdStatus] = useState("");
  const [quickJumpId, setQuickJumpId] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [createDate, setCreateDate] = useState<string | null>(null);

  const openAssignModal = (shift: AgencyShiftItem) => {
    setErrorSourceModal(null);
    setAssignShiftId(shift.id);
    setCandidateMode("agency");
    setSelectedCandidateIds([]);
    setCandidateSearch("");
    setAgencyRecs([]);
    setSelfRegRecs([]);
    setQuickName("");
    setQuickPhone("");
    setQuickInn("");
    setQuickBirthDate("");
    setQuickPassportSeries("");
    setQuickPassportNumber("");
    setQuickMedBook("");
    setQuickHomeAddress("");
    setQuickHomeLat(null);
    setQuickHomeLng(null);
    setQuickNpdStatus("");
    setQuickJumpId("");
  };

  const toggleCandidateId = (id: string) => {
    setSelectedCandidateIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  useEffect(() => {
    if (!submittingRef.current) return;
    submittingRef.current = false;
    if (!bannerError) {
      setErrorSourceModal(null);
      setAssignShiftId(null);
      setCreateOpen(false);
    }
  }, [renderedAt, bannerError]);

  useEffect(() => {
    if (!assignShift) return;
    let active = true;
    setRecsLoading(true);
    fetch(`/api/shifts/${assignShift.id}/recommendations`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const ag = (data.agencyCandidates ?? []) as RecommendedCandidate[];
        const sr = (data.selfRegisteredCandidates ?? []) as RecommendedCandidate[];
        setAgencyRecs(ag);
        setSelfRegRecs(sr);
        const appliedSet = new Set(
          assignShift.myApplications
            .filter((a) => a.status === "PENDING" || a.status === "HIRED")
            .map((a) => a.workerId),
        );
        const freeWorkers = workers.filter((w) => !isWorkerBusyForShift(w, assignShift));
        const busyIds = new Set(
          workers.filter((w) => isWorkerBusyForShift(w, assignShift)).map((w) => w.id),
        );
        const freeAg = ag.filter((c) => !busyIds.has(c.id));
        if (
          pinnedWorkerId &&
          !appliedSet.has(pinnedWorkerId) &&
          freeWorkers.some((w) => w.id === pinnedWorkerId)
        ) {
          setCandidateMode("agency");
          setSelectedCandidateIds([pinnedWorkerId]);
          return;
        }
        const availableAgency = freeAg.filter((c) => !c.alreadyApplied);
        if (availableAgency.length > 0) {
          // Автоматически подсвечиваем лучшего (или до remaining лучших, макс. 3) из базы
          const seatsLeft = Math.max(1, assignShift.headcount - assignShift.hiredCount);
          const autoCount = Math.min(availableAgency.length, seatsLeft, 3);
          setSelectedCandidateIds(availableAgency.slice(0, autoCount).map((c) => c.id));
        } else if (freeWorkers.some((w) => !appliedSet.has(w.id))) {
          const firstExtra = freeWorkers.find((w) => !appliedSet.has(w.id));
          if (firstExtra) setSelectedCandidateIds([firstExtra.id]);
        } else if (sr.some((c) => !c.alreadyApplied)) {
          const firstSelf = sr.find((c) => !c.alreadyApplied);
          if (firstSelf) {
            setCandidateMode("self_reg");
            setSelectedCandidateIds([firstSelf.id]);
          }
        } else {
          setSelectedCandidateIds([]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setRecsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [assignShift, pinnedWorkerId, workers]);

  const applyQuickLookup = (res: WorkerLookupResult) => {
    const f = res.fields;
    if (f.name) setQuickName(f.name);
    if (f.phone) setQuickPhone(f.phone);
    if (f.inn) setQuickInn(f.inn);
    if (f.birthDate) setQuickBirthDate(f.birthDate);
    if (f.passportSeries) setQuickPassportSeries(f.passportSeries);
    if (f.passportNumber) setQuickPassportNumber(f.passportNumber);
    if (f.medBookNumber) setQuickMedBook(f.medBookNumber);
    if (f.homeAddress) setQuickHomeAddress(f.homeAddress);
    if (f.homeLat !== null) setQuickHomeLat(f.homeLat);
    if (f.homeLng !== null) setQuickHomeLng(f.homeLng);
    if (f.npdStatus && f.npdStatus !== "UNKNOWN") setQuickNpdStatus(f.npdStatus);
    if (f.jumpContractorId) setQuickJumpId(f.jumpContractorId);
  };

  const applyQuickScan = (f: ScannedDocumentFields) => {
    if (f.fullName) setQuickName(f.fullName);
    if (f.birthDate) setQuickBirthDate(f.birthDate);
    if (f.passportSeries) setQuickPassportSeries(f.passportSeries);
    if (f.passportNumber) setQuickPassportNumber(f.passportNumber);
    if (f.medBookNumber) setQuickMedBook(f.medBookNumber);
    if (f.inn) setQuickInn(f.inn);
    if (f.homeAddress) setQuickHomeAddress(f.homeAddress);
  };

  useEffect(() => {
    if (!assignShift && !createOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAssignShiftId(null);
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
    if (hotelFilter === "PARTNERS") return shifts.filter((s) => s.isPartner);
    if (hotelFilter === "MARKET") return shifts.filter((s) => !s.isPartner);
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
            Все открытые заявки от отелей и ресторанов. Ставки указаны к получению агентством от Horeca.tech (комиссия 5%, включая эквайринг, уже учтена по оферте).
          </p>
        </div>

        {partnerHotels.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setCreateDate(null);
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2C2C2E] transition-colors shrink-0 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Новая смена
          </button>
        )}
      </div>

      {/* Незаполненные реквизиты (нейтральная плашка) */}
      {!requisitesStatus.ready && (
        <div className="rounded-2xl bg-[#F4F4F5] px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 text-xs sm:text-sm leading-relaxed">
            <div className="font-medium text-[#111111]">
              Заполните реквизиты агентства для выплат
            </div>
            <div className="font-light text-black/55 mt-0.5">
              Чтобы предлагать сотрудников на смены, укажите:{" "}
              {requisitesStatus.missing.join(", ")}.
            </div>
          </div>
          <Link
            href="/agency/settings#requisites"
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors shrink-0 self-start sm:self-auto"
          >
            Заполнить реквизиты
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Выбранный сотрудник из раздела «Сотрудники» */}
      {pinnedWorker && (
        <div className="rounded-2xl bg-[#F4F4F5] px-5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-black/75">
          <span>
            Выбран сотрудник <b className="font-medium text-[#111111]">{pinnedWorker.name}</b> — нажмите{" "}
            <b className="font-medium text-[#111111]">«Предложить сотрудника»</b> на нужной смене ниже.
          </span>
          <button
            type="button"
            onClick={() => setPinnedWorkerId(null)}
            className="p-1 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.06] shrink-0"
            aria-label="Сбросить выбор сотрудника"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Уведомления после действий */}
      {bannerOk && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-[#111111] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#3F6212]" />
          <span>{bannerOk}</span>
        </div>
      )}
      {bannerError && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-black/80 flex items-center gap-2.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#111111] shrink-0" aria-hidden="true" />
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
          {hotels.length > 0 && (
            <>
              <select
                value={hotelFilter}
                onChange={(e) => setHotelFilter(e.target.value)}
                aria-label="Фильтр по заказчику"
                className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] font-normal text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
              >
                <option value="ALL">Все компании</option>
                {partnerHotels.length > 0 && <option value="PARTNERS">Наши партнёры</option>}
                <option value="MARKET">Открытый рынок</option>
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
        tableRows.length === 0 ? (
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
            {tab === "active" && partnerHotels.length > 0 && (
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
                  const canSubmit = s.bucket !== "completed" && s.status === "OPEN" && remaining > 0;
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
                        <div className="text-[12px] font-light text-black/50 mt-0.5 flex items-center gap-1.5 min-w-0">
                          <span className="font-normal text-[#4F46E5] shrink-0">{s.hotelName}</span>
                          {!s.isPartner && (
                            <span className="px-1.5 py-0.5 rounded bg-black/[0.05] text-black/55 text-[10px] font-medium shrink-0">
                              Открытая
                            </span>
                          )}
                          <span className="truncate min-w-0">
                            · {s.positionName}{s.departmentName ? ` · ${s.departmentName}` : ""}
                          </span>
                        </div>
                        {s.myApplications.length > 0 && (
                          <div className="text-[11px] font-light text-black/55 mt-1 truncate">
                            Наши: {s.myApplications.map((a) => a.workerName).join(", ")}
                          </div>
                        )}
                        {canSubmit && s.matchingWorkersCount > 0 && (
                          <div className="mt-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-[10px] font-medium">
                              Подходят из вашей базы: {s.matchingWorkersCount}
                            </span>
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
                            onClick={() => openAssignModal(s)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors whitespace-nowrap"
                          >
                            <Send className="w-3 h-3" />
                            {s.myApplications.length > 0 ? "Предложить ещё" : "Предложить сотрудника"}
                          </button>
                        ) : s.bucket === "completed" && s.status !== "CANCELLED" ? (
                          <Link
                            href="/agency/finance"
                            className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors whitespace-nowrap"
                          >
                            Начисления
                          </Link>
                        ) : s.status === "CANCELLED" ? (
                          <span className="text-xs text-black/40">Отменена</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openAssignModal(s)}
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
                const canSubmit = s.bucket !== "completed" && s.status === "OPEN" && remaining > 0;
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

                    {canSubmit && s.matchingWorkersCount > 0 && (
                      <div className="text-[11px] font-medium text-[#3F6212] bg-[#ECFCCB]/70 rounded-xl px-3 py-1.5 inline-block">
                        Подходят из вашей базы: {s.matchingWorkersCount}
                      </div>
                    )}

                    {canSubmit ? (
                      <button
                        type="button"
                        onClick={() => openAssignModal(s)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white py-2.5 text-xs font-medium hover:bg-[#2C2C2E] transition-colors"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {s.myApplications.length > 0 ? "Предложить ещё" : "Предложить сотрудника"}
                      </button>
                    ) : s.status === "CANCELLED" ? (
                      <div className="w-full text-center py-2 text-xs text-black/45">
                        Смена отменена
                      </div>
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
                        onClick={() => openAssignModal(s)}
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
                    partnerHotels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCreateDate(day.key);
                          setCreateOpen(true);
                        }}
                        title="Создать смену на этот день"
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
                          onClick={() => openAssignModal(s)}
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
            {!weekDays.some((d) => d.shifts.length > 0 || d.isToday) ? (
              <div className="rounded-[20px] bg-[#F4F4F5] py-12 px-6 text-center space-y-3">
                <p className="text-sm font-medium text-[#111111]">На этой неделе смен нет</p>
                <p className="text-xs font-light text-black/50">
                  Перейдите на текущую неделю или откройте таблицу активных смен.
                </p>
                {weekOffset !== 0 && (
                  <button
                    type="button"
                    onClick={() => setWeekOffset(0)}
                    className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                  >
                    Вернуться к текущей неделе
                  </button>
                )}
              </div>
            ) : (
              weekDays.map((day) => {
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
                            onClick={() => openAssignModal(s)}
                            className="w-full inline-flex items-center justify-center rounded-full bg-[#111111] text-white py-2 text-xs font-medium"
                          >
                            {s.bucket !== "completed" && s.status === "OPEN" && s.hiredCount < s.headcount
                              ? "Предложить сотрудника"
                              : "Состав смены"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* МОДАЛКА 1: Подача кандидата / состав смены */}
      {assignShift &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
            onClick={() => setAssignShiftId(null)}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5"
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
                  {assignShift.address && (
                    <p className="inline-flex items-center gap-1 text-[11px] font-light text-black/50 mt-1">
                      <MapPin className="w-3 h-3 text-[#5250F7]" />
                      {assignShift.address}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setAssignShiftId(null)}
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

              {/* Форма подачи кандидата (если смена открыта и не завершена) */}
              {assignShift.bucket !== "completed" &&
                assignShift.status === "OPEN" &&
                assignShift.hiredCount < assignShift.headcount &&
                (!requisitesStatus.ready ? (
                  <div className="rounded-2xl bg-[#F4F4F5] p-4 space-y-3">
                    <div className="space-y-1 text-xs text-black/65 leading-relaxed">
                      <div className="text-sm font-medium text-[#111111]">
                        Заполните реквизиты агентства
                      </div>
                      <p>
                        Для автоматических выплат по сменам через API Т-Банка и подачи сотрудников
                        укажите: <span className="text-[#111111]">{requisitesStatus.missing.join(", ")}</span>.
                      </p>
                    </div>
                    <Link
                      href="/agency/settings#requisites"
                      className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                    >
                      Заполнить реквизиты агентства
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                ) : (
                  <form
                    action={submitAgencyCandidate}
                    onSubmit={() => {
                      submittingRef.current = true;
                      setErrorSourceModal("assign");
                    }}
                    className="space-y-4"
                  >
                    {bannerError && errorSourceModal === "assign" && (
                      <div className="rounded-2xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-[#111111]">
                        {bannerError}
                      </div>
                    )}
                    <input type="hidden" name="shiftId" value={assignShift.id} />

                    {(() => {
                      const freeWorkersForShift = workers.filter(
                        (w) => !isWorkerBusyForShift(w, assignShift),
                      );
                      const busyIdsForShift = new Set(
                        workers
                          .filter((w) => isWorkerBusyForShift(w, assignShift))
                          .map((w) => w.id),
                      );
                      const freeAgencyRecs = agencyRecs.filter(
                        (c) => !busyIdsForShift.has(c.id),
                      );
                      const freeAgencyCount = new Set([
                        ...freeAgencyRecs.map((c) => c.id),
                        ...freeWorkersForShift.map((w) => w.id),
                      ]).size;
                      const pinnedIsBusy = Boolean(
                        pinnedWorker && isWorkerBusyForShift(pinnedWorker, assignShift),
                      );
                      return (
                    <>
                    {pinnedIsBusy && pinnedWorker && (
                      <div className="rounded-2xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-black/75">
                        Сотрудник <b className="text-[#111111]">{pinnedWorker.name}</b> уже занят на другой смене в эти даты — ниже показаны только свободные сотрудники.
                      </div>
                    )}
                    <div className="flex items-center gap-5 border-b border-black/[0.08] overflow-x-auto overflow-y-hidden">
                      <button
                        type="button"
                        onClick={() => {
                          setCandidateMode("agency");
                          setSelectedCandidateIds((prev) => {
                            const agencyIdSet = new Set([
                              ...freeAgencyRecs.filter((c) => !c.alreadyApplied).map((c) => c.id),
                              ...freeWorkersForShift.map((w) => w.id),
                            ]);
                            const kept = prev.filter((id) => agencyIdSet.has(id));
                            if (kept.length > 0) return kept;
                            const available = freeAgencyRecs.filter((c) => !c.alreadyApplied);
                            return available.length > 0 ? [available[0].id] : [];
                          });
                        }}
                        className={`inline-flex items-center gap-1.5 pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
                          candidateMode === "agency"
                            ? "border-[#111111] text-[#111111] font-medium"
                            : "border-transparent text-black/45 hover:text-[#111111]"
                        }`}
                      >
                        <span>Из вашей базы</span>
                        <span className="text-[11px] tabular-nums text-black/40">
                          {freeAgencyCount}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCandidateMode("self_reg");
                          const first = selfRegRecs.find((c) => !c.alreadyApplied);
                          setSelectedCandidateIds(first ? [first.id] : []);
                        }}
                        className={`inline-flex items-center gap-1.5 pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
                          candidateMode === "self_reg"
                            ? "border-[#111111] text-[#111111] font-medium"
                            : "border-transparent text-black/45 hover:text-[#111111]"
                        }`}
                      >
                        <span>Зарегистрировались сами</span>
                        <span className="text-[11px] tabular-nums text-[#5250F7]">
                          {selfRegRecs.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCandidateMode("quick");
                          setSelectedCandidateIds([]);
                        }}
                        className={`pb-2.5 text-xs sm:text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
                          candidateMode === "quick"
                            ? "border-[#111111] text-[#111111] font-medium"
                            : "border-transparent text-black/45 hover:text-[#111111]"
                        }`}
                      >
                        Новый + Jump/БД
                      </button>
                    </div>

                    {candidateMode === "agency" || candidateMode === "self_reg" ? (
                      <div className="space-y-2.5">
                        {selectedCandidateIds.map((id) => (
                          <input key={id} type="hidden" name="workerIds" value={id} />
                        ))}
                        {candidateMode === "agency" && workers.length > 5 && (
                          <input
                            type="search"
                            value={candidateSearch}
                            onChange={(e) => setCandidateSearch(e.target.value)}
                            placeholder="Поиск по ФИО, должности или телефону в базе агентства…"
                            className="input !py-2 !text-xs"
                          />
                        )}
                        {recsLoading ? (
                          <div className="flex items-center justify-center gap-2 py-8 text-xs text-black/50">
                            <Loader2 className="w-4 h-4 animate-spin text-[#5250F7]" />
                            Подбираем подходящих сотрудников из вашей базы…
                          </div>
                        ) : (
                          (() => {
                            // В «Из вашей базы» объединяем гео-рекомендации и свободных сотрудников из `workers`,
                            // полностью скрывая тех, кто уже занят (HIRED) на пересекающиеся даты смены.
                            let list: RecommendedCandidate[];
                            if (candidateMode === "agency") {
                              const recById = new Set(freeAgencyRecs.map((r) => r.id));
                              const activeAppliedIds = new Set(
                                (assignShift?.myApplications ?? [])
                                  .filter((a) => a.status === "PENDING" || a.status === "HIRED")
                                  .map((a) => a.workerId),
                              );
                              const extraWorkers: RecommendedCandidate[] = freeWorkersForShift
                                .filter((w) => !recById.has(w.id))
                                .map((w) => {
                                  const parts = w.name.trim().split(/\s+/).filter(Boolean);
                                  const initials =
                                    parts.length >= 2
                                      ? (parts[0][0] + parts[1][0]).toUpperCase()
                                      : (w.name.slice(0, 2) || "??").toUpperCase();
                                  const posMatch = w.positionIds.includes(assignShift.positionId);
                                  const reasons: string[] = [];
                                  if (posMatch) reasons.push(assignShift.positionName);
                                  else if (w.positions.length > 0) reasons.push(w.positions[0]);
                                  else reasons.push("База агентства");
                                  return {
                                    id: w.id,
                                    name: w.name,
                                    initials,
                                    phone: w.phone,
                                    city: w.city,
                                    metro: null,
                                    homeAddress: w.homeAddress,
                                    positions: w.positions,
                                    hasMedBook: w.hasMedBook,
                                    hasInn: w.hasInn,
                                    npdStatus: null,
                                    hasJump: false,
                                    sbStatus: "NONE",
                                    isTop: false,
                                    avgRating: null,
                                    ratingsCount: 0,
                                    shiftsCount: 0,
                                    noShows: 0,
                                    distanceKm: null,
                                    distanceLabel: null,
                                    matchScore: posMatch ? 20 : 0,
                                    reasons,
                                    source: "AGENCY",
                                    agencyName: agencyName,
                                    alreadyApplied: activeAppliedIds.has(w.id),
                                  };
                                });
                              const merged = [...freeAgencyRecs, ...extraWorkers];
                              const q = candidateSearch.trim().toLowerCase();
                              list = q
                                ? merged.filter(
                                    (c) =>
                                      c.name.toLowerCase().includes(q) ||
                                      (c.phone ?? "").toLowerCase().includes(q) ||
                                      c.positions.some((p) => p.toLowerCase().includes(q)),
                                  )
                                : merged;
                            } else {
                              list = selfRegRecs;
                            }

                            if (list.length === 0) {
                              const allBusyOnDates =
                                candidateMode === "agency" &&
                                workers.length > 0 &&
                                freeWorkersForShift.length === 0;
                              return (
                                <div className="rounded-2xl bg-[#F4F4F5] p-5 text-center space-y-2">
                                  <p className="text-xs font-medium text-[#111111]">
                                    {allBusyOnDates
                                      ? "На эти даты все сотрудники из вашей базы уже заняты"
                                      : candidateMode === "agency"
                                        ? "Свободных сотрудников в вашей базе пока нет"
                                        : "Свободных самостоятельных сотрудников рядом пока нет"}
                                  </p>
                                  <p className="text-[11px] font-light text-black/50">
                                    {allBusyOnDates
                                      ? "Занятые на пересекающихся сменах сотрудники скрыты. Вы можете добавить нового кандидата во вкладке «Новый + Jump/БД»."
                                      : candidateMode === "agency"
                                        ? "Добавьте сотрудника в разделе «Сотрудники» или на вкладке «Новый + Jump/БД» (приглашённые по email появятся в базе после их подтверждения)."
                                        : "Переключитесь на соседнюю вкладку или добавьте нового кандидата через Jump/ФНС."}
                                  </p>
                                </div>
                              );
                            }

                            const availableList = list.filter((c) => !c.alreadyApplied);
                            const selectTopN = (n: number) => {
                              setSelectedCandidateIds(availableList.slice(0, n).map((c) => c.id));
                            };

                            return (
                              <div className="space-y-2.5">
                                {/* Панель массового выбора наиболее подходящих */}
                                {candidateMode === "agency" && availableList.length > 0 && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F4F4F5]/80 px-3 py-2 text-[11px]">
                                    <span className="text-black/65 font-medium">
                                      Подборка по совпадению · выбрано{" "}
                                      <span className="text-[#5250F7] tabular-nums">
                                        {selectedCandidateIds.length}
                                      </span>
                                    </span>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {availableList.length >= 2 && (
                                        <button
                                          type="button"
                                          onClick={() => selectTopN(2)}
                                          className="rounded-full bg-white border border-black/10 px-2.5 py-1 font-medium text-[#111111] hover:border-[#5250F7] hover:text-[#5250F7] transition-colors"
                                        >
                                          Топ-2
                                        </button>
                                      )}
                                      {availableList.length >= 3 && (
                                        <button
                                          type="button"
                                          onClick={() => selectTopN(3)}
                                          className="rounded-full bg-white border border-black/10 px-2.5 py-1 font-medium text-[#111111] hover:border-[#5250F7] hover:text-[#5250F7] transition-colors"
                                        >
                                          Топ-3
                                        </button>
                                      )}
                                      {availableList.length >= 4 && (
                                        <button
                                          type="button"
                                          onClick={() => selectTopN(Math.min(availableList.length, 5))}
                                          className="rounded-full bg-white border border-black/10 px-2.5 py-1 font-medium text-[#111111] hover:border-[#5250F7] hover:text-[#5250F7] transition-colors"
                                        >
                                          Топ-{Math.min(availableList.length, 5)}
                                        </button>
                                      )}
                                      {selectedCandidateIds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedCandidateIds([])}
                                          className="px-2 py-1 text-black/45 hover:text-[#111111] transition-colors"
                                        >
                                          Сбросить
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}

                                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                                  {list.map((c, idx) => {
                                    const selected = selectedCandidateIds.includes(c.id);
                                    const isRecommended =
                                      candidateMode === "agency" &&
                                      !c.alreadyApplied &&
                                      idx < 3 &&
                                      c.matchScore > 0;
                                    return (
                                      <button
                                        key={c.id}
                                        type="button"
                                        disabled={c.alreadyApplied}
                                        onClick={() =>
                                          candidateMode === "agency"
                                            ? toggleCandidateId(c.id)
                                            : setSelectedCandidateIds([c.id])
                                        }
                                        className={`w-full text-left rounded-2xl border p-3 transition-all ${
                                          c.alreadyApplied
                                            ? "border-black/[0.05] bg-[#FAFAFB] opacity-55 cursor-not-allowed"
                                            : selected
                                              ? "border-[#5250F7] bg-[#EEF2FF]/45 ring-1 ring-[#5250F7]"
                                              : "border-black/[0.08] bg-white hover:border-black/20"
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="flex items-center gap-2.5 min-w-0">
                                            {candidateMode === "agency" && (
                                              <span
                                                className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                                                  c.alreadyApplied
                                                    ? "border-black/15 bg-black/[0.04]"
                                                    : selected
                                                      ? "border-[#5250F7] bg-[#5250F7] text-white"
                                                      : "border-black/25 bg-white"
                                                }`}
                                              >
                                                {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                                              </span>
                                            )}
                                            <div
                                              className={`w-8 h-8 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                                                candidateMode === "self_reg"
                                                  ? "bg-[#ECFCCB] text-[#3F6212]"
                                                  : "bg-[#EEF2FF] text-[#4338CA]"
                                              }`}
                                            >
                                              {c.initials}
                                            </div>
                                            <div className="min-w-0">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-xs font-medium text-[#111111] truncate">
                                                  {c.name}
                                                </span>
                                                {isRecommended && (
                                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#EEF2FF] text-[#4338CA]">
                                                    Подходит #{idx + 1}
                                                  </span>
                                                )}
                                                {c.avgRating !== null && (
                                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#ECFCCB] text-[#3F6212]">
                                                    <Star className="w-2.5 h-2.5 fill-current" />
                                                    {c.avgRating.toFixed(1)}
                                                  </span>
                                                )}
                                                {c.alreadyApplied && (
                                                  <span className="text-[10px] text-black/45">
                                                    уже подан
                                                  </span>
                                                )}
                                              </div>
                                              <div className="flex items-center gap-1 text-[11px] font-light text-black/55 truncate mt-0.5">
                                                <MapPin className="w-3 h-3 text-[#5250F7] shrink-0" />
                                                <span className="truncate">
                                                  {c.homeAddress || c.city || "Адрес не указан"}
                                                </span>
                                              </div>
                                            </div>
                                          </div>

                                          {c.distanceLabel && (
                                            <span className="px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[10px] font-semibold shrink-0 tabular-nums">
                                              {c.distanceLabel}
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-1.5 flex-wrap mt-2">
                                          {c.reasons.map((r) => (
                                            <span
                                              key={r}
                                              className="px-2 py-0.5 rounded-full bg-black/[0.05] text-black/65 text-[10px] font-medium"
                                            >
                                              {r}
                                            </span>
                                          ))}
                                          {c.hasMedBook && (
                                            <span className="px-2 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-[10px] font-medium">
                                              ЛМК
                                            </span>
                                          )}
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })()
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <input type="hidden" name="npdStatus" value={quickNpdStatus} />
                        <input type="hidden" name="jumpContractorId" value={quickJumpId} />
                        <input type="hidden" name="birthDate" value={quickBirthDate} />

                        <DocumentScannerButton onScanned={applyQuickScan} compact />

                        <WorkerLookupBar
                          inn={quickInn}
                          phone={quickPhone}
                          onInnChange={setQuickInn}
                          onPhoneChange={setQuickPhone}
                          onLookupResult={applyQuickLookup}
                          compact
                        />

                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-black/65 mb-1.5">
                              ФИО *
                            </label>
                            <input
                              name="quickName"
                              required
                              value={quickName}
                              onChange={(e) => setQuickName(e.target.value)}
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
                              value={quickPhone}
                              onChange={(e) => setQuickPhone(e.target.value)}
                              placeholder="+7 999 000-00-00"
                              className="input !text-sm"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-black/65 mb-1.5">
                            Адрес места жительства
                          </label>
                          <AddressAutocomplete
                            city={assignShift.city}
                            value={quickHomeAddress}
                            lat={quickHomeLat}
                            lng={quickHomeLng}
                            onSelectAddress={(item) => {
                              setQuickHomeAddress(item.address);
                              setQuickHomeLat(item.lat);
                              setQuickHomeLng(item.lng);
                            }}
                          />
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <input
                            name="inn"
                            value={quickInn}
                            onChange={(e) => setQuickInn(e.target.value)}
                            placeholder="ИНН (12)"
                            className="input !py-2 !text-xs"
                          />
                          <input
                            name="passportSeries"
                            value={quickPassportSeries}
                            onChange={(e) => setQuickPassportSeries(e.target.value)}
                            placeholder="Серия (4)"
                            className="input !py-2 !text-xs"
                          />
                          <input
                            name="passportNumber"
                            value={quickPassportNumber}
                            onChange={(e) => setQuickPassportNumber(e.target.value)}
                            placeholder="Номер (6)"
                            className="input !py-2 !text-xs"
                          />
                          <input
                            name="medBookNumber"
                            value={quickMedBook}
                            onChange={(e) => setQuickMedBook(e.target.value)}
                            placeholder="Медкнижка"
                            className="input !py-2 !text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {candidateMode !== "quick" &&
                    !recsLoading &&
                    (candidateMode === "agency" ? freeAgencyCount === 0 : selfRegRecs.length === 0) ? (
                      <div className="space-y-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setCandidateMode("quick");
                            setSelectedCandidateIds([]);
                          }}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
                        >
                          <UserPlus className="w-4 h-4" />
                          Добавить сотрудника
                        </button>
                        <div className="text-center">
                          <Link
                            href="/agency/workers"
                            className="text-xs text-black/55 hover:text-[#111111] underline underline-offset-2"
                          >
                            или перейти в раздел «Сотрудники»
                          </Link>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="grid sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-black/65 mb-1.5">
                              Ваша ставка к получению, ₽/час *
                            </label>
                            <input
                              name="quotedHourlyRate"
                              type="number"
                              min={100}
                              step={1}
                              required
                              defaultValue={assignShift.hourlyRate ?? 500}
                              className="input !text-sm font-medium"
                            />
                            <p className="text-[11px] font-light text-black/45 mt-1">
                              Комиссия Horeca.tech 5% уже вычтена из цены смены.
                            </p>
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

                        <SubmitButton
                          disabled={candidateMode !== "quick" && selectedCandidateIds.length === 0}
                          pendingLabel="Отправляем…"
                          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {candidateMode === "self_reg"
                            ? "Отправить запрос сотруднику (152-ФЗ)"
                            : candidateMode === "quick"
                              ? "Предложить сотрудника в отель"
                              : selectedCandidateIds.length === 0
                                ? "Выберите сотрудников"
                                : selectedCandidateIds.length === 1
                                  ? "Предложить 1 сотрудника в отель"
                                  : `Предложить сотрудников (${selectedCandidateIds.length}) в отель`}
                        </SubmitButton>
                      </>
                    )}
                    </>
                      );
                    })()}
                  </form>
                ))}
            </div>
          </div>,
          document.body,
        )}

      <CreateAgencyShiftModal
        open={createOpen}
        defaultDate={createDate ?? tomorrowYmd}
        partnerHotels={partnerHotels}
        positions={positions}
        bannerError={errorSourceModal === "create" ? bannerError : undefined}
        onClose={() => {
          setErrorSourceModal(null);
          setCreateOpen(false);
          setCreateDate(null);
        }}
        onSubmitting={() => {
          submittingRef.current = true;
          setErrorSourceModal("create");
        }}
      />
    </div>
  );
}
