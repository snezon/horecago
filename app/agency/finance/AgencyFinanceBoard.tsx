"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileCode2, FileSpreadsheet, FileText, Building2, CheckCircle2, Clock, Send } from "lucide-react";
import { formatRub } from "@/lib/datetime";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { requestAgencyPayoutAction } from "./actions";

export interface AccrualRow {
  id: string;
  workerId: string;
  workerName: string;
  workerTaxStatus: "NPD" | "GPH_TK" | "IP" | "IP_NPD";
  workerInn: string | null;
  shiftTitle: string;
  positionName: string;
  hotelId: string;
  hotelName: string;
  departmentName: string | null;
  dateLabel: string;
  monthKey: string;
  hours: number;
  isFactHours: boolean;
  hourlyRate: number;
  grossAmount: number;
  payoutState: "PAID" | "PROCESSING" | "TO_PAY" | "PENDING_REVIEW" | "IN_PROGRESS" | "NO_SHOW";
}

export interface HotelPayoutSummary {
  hotelId: string;
  hotelName: string;
  contractNumber: string | null;
  contractDate: string | null;
  vatRate: number;
  commissionPct: number;
  paymentDays: number;
  confirmedHours: number;
  baseAmount: number;
  vatAmount: number;
  totalWithVat: number;
  commissionAmount: number;
  netReceivable: number;
  paidNet: number;
  unpaidNet: number;
  paymentStatus: "PAID" | "PARTIAL" | "UNPAID" | "EMPTY";
}

export interface AgencySettlementRow {
  id: string;
  year: number;
  month: number;
  monthLabel: string;
  docNumber: string;
  updNumber: string;
  shiftsCount: number;
  confirmedHours: number;
  grossAmountRub: number;
  commissionPct: number;
  commissionAmountRub: number;
  commissionVatPct: number;
  commissionVatRub: number;
  edoSentLabel: string | null;
}

export interface AgencyPayoutRequestRow {
  id: string;
  requestNumber: string;
  status: "PENDING" | "PAID";
  shiftsCount: number;
  confirmedHours: number;
  grossAmountRub: number;
  commissionPct: number;
  commissionAmountRub: number;
  netPayoutRub: number;
  createdLabel: string;
  paidLabel: string | null;
}

interface Props {
  agencyName: string;
  accruals: AccrualRow[];
  hotels: HotelPayoutSummary[];
  settlements: AgencySettlementRow[];
  payoutRequests: AgencyPayoutRequestRow[];
  payoutReadyAmount: number;
  payoutReadyShiftsCount: number;
  requisitesReady: boolean;
  accountLast4: string | null;
  payoutOk?: string;
  payoutErr?: string;
  initialTab?: TabKey;
  monthFrom: string;
  monthTo: string;
  monthLabel: string;
  periodKey: string;
  periodOptions: Array<{ value: string; label: string }>;
}

type TabKey = "accruals" | "workers" | "payouts" | "documents";
type StatusFilter = "ALL" | "TO_PAY" | "PAID" | "PENDING";
type TaxFilter = "ALL" | "NPD" | "GPH_TK" | "IP";

function taxStatusBadge(taxStatus: AccrualRow["workerTaxStatus"]) {
  if (taxStatus === "GPH_TK") {
    return { label: "ГПХ / ТК", cls: "bg-[#F4F4F5] text-black/70" };
  }
  if (taxStatus === "IP") {
    return { label: "ИП", cls: "bg-[#EEF2FF] text-[#4338CA]" };
  }
  return { label: "СЗ", cls: "bg-[#ECFCCB] text-[#3F6212]" };
}

function accrualStatusPill(state: AccrualRow["payoutState"]) {
  if (state === "PAID") {
    return { label: "Оплачено", cls: "bg-[#A3D133] text-[#1A2E05]" };
  }
  if (state === "PROCESSING") {
    return { label: "В выплате", cls: "bg-[#E0E7FF] text-[#3730A3]" };
  }
  if (state === "TO_PAY") {
    return { label: "К оплате", cls: "bg-[#EEF2FF] text-[#4338CA]" };
  }
  if (state === "NO_SHOW") {
    return { label: "Невыход", cls: "bg-[#FBCFE8] text-[#9D174D]" };
  }
  if (state === "IN_PROGRESS") {
    return { label: "Идёт смена", cls: "bg-black/[0.06] text-black/65" };
  }
  return { label: "На сверке", cls: "bg-[#FEF3C7] text-[#92400E]" };
}

function hotelStatusPill(state: HotelPayoutSummary["paymentStatus"]) {
  if (state === "PAID") {
    return { label: "Оплачено", cls: "bg-[#A3D133] text-[#1A2E05]" };
  }
  if (state === "PARTIAL") {
    return { label: "Частично", cls: "bg-[#FEF3C7] text-[#92400E]" };
  }
  if (state === "UNPAID") {
    return { label: "Ожидает оплаты", cls: "bg-[#EEF2FF] text-[#4338CA]" };
  }
  return { label: "Нет начислений", cls: "bg-black/[0.06] text-black/50" };
}

export function AgencyFinanceBoard({
  agencyName,
  accruals,
  hotels,
  settlements,
  payoutRequests,
  payoutReadyAmount,
  payoutReadyShiftsCount,
  requisitesReady,
  accountLast4,
  payoutOk,
  payoutErr,
  initialTab = "payouts",
  monthFrom,
  monthTo,
  monthLabel,
  periodKey,
  periodOptions,
}: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [hotelFilter, setHotelFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [taxFilter, setTaxFilter] = useState<TaxFilter>("ALL");

  const matchesTaxFilter = (ts: AccrualRow["workerTaxStatus"]) => {
    if (taxFilter === "ALL") return true;
    if (taxFilter === "NPD") return ts === "NPD" || ts === "IP_NPD";
    return ts === taxFilter;
  };

  const filteredAccruals = useMemo(() => {
    return accruals.filter((a) => {
      if (hotelFilter !== "ALL" && a.hotelId !== hotelFilter) return false;
      if (!matchesTaxFilter(a.workerTaxStatus)) return false;
      if (statusFilter === "PAID" && a.payoutState !== "PAID") return false;
      if (statusFilter === "TO_PAY" && a.payoutState !== "TO_PAY") return false;
      if (
        statusFilter === "PENDING" &&
        a.payoutState !== "PENDING_REVIEW" &&
        a.payoutState !== "IN_PROGRESS"
      ) {
        return false;
      }
      return true;
    });
  }, [accruals, hotelFilter, statusFilter, taxFilter]);

  const workerSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        workerId: string;
        workerName: string;
        taxStatus: AccrualRow["workerTaxStatus"];
        inn: string | null;
        hotels: Set<string>;
        shiftsCount: number;
        confirmedHours: number;
        paidAmount: number;
        toPayAmount: number;
        pendingAmount: number;
        totalConfirmedAmount: number;
      }
    >();

    for (const a of accruals) {
      if (a.payoutState === "NO_SHOW") continue;
      if (hotelFilter !== "ALL" && a.hotelId !== hotelFilter) continue;
      if (!matchesTaxFilter(a.workerTaxStatus)) continue;

      const prev = map.get(a.workerId) ?? {
        workerId: a.workerId,
        workerName: a.workerName,
        taxStatus: a.workerTaxStatus,
        inn: a.workerInn,
        hotels: new Set<string>(),
        shiftsCount: 0,
        confirmedHours: 0,
        paidAmount: 0,
        toPayAmount: 0,
        pendingAmount: 0,
        totalConfirmedAmount: 0,
      };
      prev.hotels.add(a.hotelName);
      prev.shiftsCount += 1;
      if (a.payoutState === "PAID") {
        prev.confirmedHours = Math.round((prev.confirmedHours + a.hours) * 100) / 100;
        prev.paidAmount = Math.round((prev.paidAmount + a.grossAmount) * 100) / 100;
        prev.totalConfirmedAmount = Math.round((prev.totalConfirmedAmount + a.grossAmount) * 100) / 100;
      } else if (a.payoutState === "TO_PAY" || a.payoutState === "PROCESSING") {
        prev.confirmedHours = Math.round((prev.confirmedHours + a.hours) * 100) / 100;
        prev.toPayAmount = Math.round((prev.toPayAmount + a.grossAmount) * 100) / 100;
        prev.totalConfirmedAmount = Math.round((prev.totalConfirmedAmount + a.grossAmount) * 100) / 100;
      } else {
        prev.pendingAmount = Math.round((prev.pendingAmount + a.grossAmount) * 100) / 100;
      }
      map.set(a.workerId, prev);
    }

    return Array.from(map.values())
      .map((w) => ({
        ...w,
        hotelsLabel: Array.from(w.hotels).slice(0, 2).join(", ") + (w.hotels.size > 2 ? ` +${w.hotels.size - 2}` : ""),
      }))
      .sort((a, b) => b.totalConfirmedAmount + b.pendingAmount - (a.totalConfirmedAmount + a.pendingAmount));
  }, [accruals, hotelFilter, taxFilter]);

  const totals = useMemo(() => {
    const relevantHotels =
      hotelFilter === "ALL" ? hotels : hotels.filter((h) => h.hotelId === hotelFilter);
    const totalUnpaidNet = relevantHotels.reduce((s, h) => s + h.unpaidNet, 0);
    const totalPaidNet = relevantHotels.reduce((s, h) => s + h.paidNet, 0);
    const totalCommission = relevantHotels.reduce((s, h) => s + h.commissionAmount, 0);
    const totalConfirmedHours = relevantHotels.reduce((s, h) => s + h.confirmedHours, 0);

    let pendingSum = 0;
    let pendingCount = 0;
    for (const a of accruals) {
      if (hotelFilter !== "ALL" && a.hotelId !== hotelFilter) continue;
      if (a.payoutState === "PENDING_REVIEW" || a.payoutState === "IN_PROGRESS") {
        pendingSum += a.grossAmount;
        pendingCount++;
      }
    }

    return {
      totalUnpaidNet,
      totalPaidNet,
      totalCommission,
      totalConfirmedHours,
      pendingSum,
      pendingCount,
    };
  }, [accruals, hotels, hotelFilter]);

  return (
    <div className="space-y-6">
      {/* Шапка */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-light text-black/45 mb-1.5">
            HR-агентство · {agencyName}
          </p>
          <h1 className="text-3xl sm:text-[34px] font-medium tracking-[-0.02em] text-[#111111]">
            Финансы и документы
          </h1>
          <p className="text-sm font-light text-black/55 mt-1.5 max-w-xl">
            Выплаты поступают от Horeca.tech (комиссия 5%, включая эквайринг, уже учтена в ставках смен по оферте). Статусы оплат синхронизируются автоматически по API банка / Jump.Finance.
          </p>
        </div>

        <label className="flex items-center gap-2 text-xs font-light text-black/50 self-start sm:self-end">
          <span>Период:</span>
          <select
            aria-label="Период начислений"
            value={periodKey}
            onChange={(e) => router.push(`/agency/finance?period=${encodeURIComponent(e.target.value)}`)}
            className="rounded-xl border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-[#111111] focus:outline-none focus:border-[#4F46E5] cursor-pointer"
          >
            {periodOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Сводка: чёткое разделение «К выплате» vs «Уже оплачено» */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-4 border-y border-black/[0.08] py-5 lg:divide-x lg:divide-black/[0.08]">
        <div className="lg:pr-6">
          <div className="text-xs font-light text-black/50">К выплате (ожидает оплаты)</div>
          <div className="text-2xl font-medium text-[#111111] mt-1 tabular-nums">
            {formatRub(totals.totalUnpaidNet)} ₽
          </div>
          <div className="text-[11px] font-light text-[#4338CA] mt-0.5 tabular-nums">
            {Math.round(totals.totalConfirmedHours * 10) / 10} ч подтверждено всего
          </div>
        </div>

        <div className="lg:px-6">
          <div className="text-xs font-light text-black/50">Уже оплачено</div>
          <div className="text-2xl font-medium text-[#3F6212] mt-1 tabular-nums">
            {formatRub(totals.totalPaidNet)} ₽
          </div>
          <div className="text-[11px] font-light text-black/45 mt-0.5">
            Поступило от Horeca.tech
          </div>
        </div>

        <div className="lg:px-6">
          <div className="text-xs font-light text-black/50">Комиссия Horeca.tech (5%)</div>
          <div className="text-2xl font-medium text-[#111111] mt-1 tabular-nums">
            {formatRub(totals.totalCommission)} ₽
          </div>
          <div className="text-[11px] font-light text-black/45 mt-0.5">Уже удержана из цены смен</div>
        </div>

        <div className="lg:pl-6">
          <div className="text-xs font-light text-black/50">На сверке / в работе</div>
          <div className="text-2xl font-medium text-[#111111] mt-1 tabular-nums">
            {formatRub(totals.pendingSum)} ₽
          </div>
          <div className="text-[11px] font-light text-black/45 mt-0.5 tabular-nums">
            {totals.pendingCount} смен до закрытия
          </div>
        </div>
      </div>

      {/* Уведомления по заявке на выплату */}
      {payoutOk && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Заявка на выплату <b>{payoutOk}</b> отправлена. После перечисления по реквизитам статус обновится автоматически по выписке банка.
          </span>
        </div>
      )}
      {payoutErr && (
        <div className="rounded-2xl bg-[#F4F4F5] px-4 py-3 text-sm text-black/75 flex items-center justify-between gap-3 flex-wrap">
          <span>
            {payoutErr === "requisites"
              ? "Чтобы запросить выплату, сначала заполните банковские реквизиты HR-агентства."
              : "Нет подтверждённых неоплаченных смен для формирования заявки на выплату."}
          </span>
          {payoutErr === "requisites" && (
            <Link
              href="/agency/settings"
              className="rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
            >
              Заполнить реквизиты
            </Link>
          )}
        </div>
      )}

      {/* Кнопка запроса выплаты по подтверждённым сменам */}
      {payoutReadyShiftsCount > 0 && (
        <div className="rounded-2xl bg-[#F4F4F5]/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-[#111111] tabular-nums">
              Доступно к запросу выплаты: {formatRub(Math.round(payoutReadyAmount))} ₽
            </div>
            <div className="text-xs text-black/55">
              {payoutReadyShiftsCount} подтверждённых смен · комиссия сервиса 5% уже учтена
              {accountLast4 ? ` · на р/с ••••${accountLast4}` : ""}
            </div>
          </div>

          {requisitesReady ? (
            <form action={requestAgencyPayoutAction}>
              <SubmitButton
                pendingLabel="Отправляем заявку…"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                Запросить выплату ({formatRub(Math.round(payoutReadyAmount))} ₽)
              </SubmitButton>
            </form>
          ) : (
            <Link
              href="/agency/settings"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
            >
              Заполнить реквизиты для выплаты
            </Link>
          )}
        </div>
      )}

      {/* История заявок на выплату */}
      {payoutRequests.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] px-5 py-4 space-y-2.5">
          <div className="text-xs uppercase tracking-wide text-black/45 font-medium">
            Заявки на выплату от Horeca.tech
          </div>
          <div className="divide-y divide-black/[0.05]">
            {payoutRequests.map((pr) => (
              <div
                key={pr.id}
                className="py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs"
              >
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-semibold text-[#111111] tabular-nums">
                    {pr.requestNumber}
                  </span>
                  <span className="text-black/50">{pr.createdLabel}</span>
                  <span className="text-black/50 tabular-nums">
                    {pr.shiftsCount} смен · {pr.confirmedHours} ч
                  </span>
                </div>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="font-semibold text-sm text-[#111111]">
                    {pr.netPayoutRub.toLocaleString("ru-RU", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{" "}
                    ₽
                  </span>
                  {pr.status === "PAID" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFCCB] px-2.5 py-0.5 text-[11px] font-medium text-[#3F6212]">
                      <CheckCircle2 className="w-3 h-3" />
                      Оплачено{pr.paidLabel ? ` ${pr.paidLabel}` : ""}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-0.5 text-[11px] font-medium text-black/65">
                      <Clock className="w-3 h-3" />
                      Ожидает перевода
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Плоские табы + фильтры */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-black/[0.08]">
        <div className="flex flex-wrap items-center gap-x-5 sm:gap-x-6 gap-y-1">
          {(
            [
              { key: "payouts", label: "Выплаты по отелям", count: hotels.length },
              { key: "workers", label: "По сотрудникам", count: workerSummaries.length },
              { key: "accruals", label: "Начисления", count: accruals.length },
              { key: "documents", label: "Документы и УПД", count: settlements.length + hotels.length },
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

        {(tab === "accruals" || tab === "workers") && (
          <div className="flex items-center gap-4 pb-2.5 flex-wrap">
            <select
              value={taxFilter}
              onChange={(e) => setTaxFilter(e.target.value as TaxFilter)}
              aria-label="Тип оформления"
              className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
            >
              <option value="ALL">Все типы оформления</option>
              <option value="NPD">Самозанятые (СЗ)</option>
              <option value="GPH_TK">ГПХ / ТК</option>
              <option value="IP">ИП</option>
            </select>

            {tab === "accruals" && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                aria-label="Статус оплаты"
                className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
              >
                <option value="ALL">Все статусы</option>
                <option value="TO_PAY">К оплате</option>
                <option value="PAID">Оплачено</option>
                <option value="PENDING">На сверке / в работе</option>
              </select>
            )}

            {hotels.length > 1 && (
              <select
                value={hotelFilter}
                onChange={(e) => setHotelFilter(e.target.value)}
                aria-label="Фильтр по отелю"
                className="bg-transparent border-0 py-1 pr-6 pl-0 text-xs sm:text-[13px] text-black/65 hover:text-[#111111] focus:outline-none cursor-pointer"
              >
                <option value="ALL">Все отели</option>
                {hotels.map((h) => (
                  <option key={h.hotelId} value={h.hotelId}>
                    {h.hotelName}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* ВКЛАДКА 1: ВЫПЛАТЫ ПО ОТЕЛЯМ (Начислено · Оплачено · К выплате · Статус) */}
      {tab === "payouts" &&
        (hotels.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center space-y-3">
            <p className="text-sm font-light text-black/60">
              Выплаты и сверки появятся после закрытия смен ваших сотрудников.
            </p>
            <Link
              href="/agency/shifts"
              className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              Открыть смены
            </Link>
          </div>
        ) : (
          <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="hidden lg:grid grid-cols-[1.8fr_1fr_0.95fr_0.95fr_1fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Отель и условия</span>
              <span>Начислено</span>
              <span>Оплачено</span>
              <span>К выплате</span>
              <span className="text-right">Статус синхронизации</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {hotels.map((h) => {
                const st = hotelStatusPill(h.paymentStatus);
                return (
                  <div
                    key={h.hotelId}
                    className="px-5 py-4 grid lg:grid-cols-[1.8fr_1fr_0.95fr_0.95fr_1fr] gap-3 items-center hover:bg-[#FAFAFB]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#111111] truncate">{h.hotelName}</div>
                      <div className="text-xs font-light text-black/50 mt-0.5">
                        {Math.round(h.confirmedHours * 10) / 10} ч · НДС {h.vatRate}% · комиссия{" "}
                        {h.commissionPct}% · {h.paymentDays} дн.
                      </div>
                    </div>

                    <div className="tabular-nums">
                      <div className="text-sm font-medium text-[#111111]">
                        <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                          Начислено:
                        </span>
                        {formatRub(h.netReceivable)} ₽
                      </div>
                      <div className="text-[11px] font-light text-black/45">
                        с НДС: {formatRub(h.totalWithVat)} ₽
                      </div>
                    </div>

                    <div className="text-sm font-medium text-[#3F6212] tabular-nums">
                      <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                        Оплачено:
                      </span>
                      {formatRub(h.paidNet)} ₽
                    </div>

                    <div className="text-sm font-semibold text-[#111111] tabular-nums">
                      <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                        К выплате:
                      </span>
                      {formatRub(h.unpaidNet)} ₽
                    </div>

                    <div className="flex lg:justify-end">
                      <span
                        title="Обновляется автоматически после подтверждения поступления по API банка / Jump.Finance"
                        className={`inline-flex px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

      {/* ВКЛАДКА 1.5: ПО СОТРУДНИКАМ (Итого часов, тип оформления СЗ / ГПХ-ТК / ИП, начисления по сменам) */}
      {tab === "workers" &&
        (workerSummaries.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-[#111111]">Нет начислений по сотрудникам за выбранный период</p>
            <p className="text-xs font-light text-black/55">
              Сбросьте фильтры или выберите другой период. Тип оформления (СЗ / ГПХ-ТК / ИП) задаётся в карточке сотрудника в разделе «Сотрудники».
            </p>
          </div>
        ) : (
          <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="hidden lg:grid grid-cols-[1.8fr_0.95fr_0.9fr_0.9fr_0.9fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Сотрудник и оформление</span>
              <span>Смены и часы</span>
              <span>Оплачено</span>
              <span>К выплате</span>
              <span className="text-right">На сверке</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {workerSummaries.map((w) => {
                const badge = taxStatusBadge(w.taxStatus);
                return (
                  <div
                    key={w.workerId}
                    className="px-5 py-4 grid lg:grid-cols-[1.8fr_0.95fr_0.9fr_0.9fr_0.9fr] gap-3 items-center hover:bg-[#FAFAFB]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#111111] truncate">
                          {w.workerName}
                        </span>
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="text-xs font-light text-black/50 mt-0.5 truncate">
                        {w.hotelsLabel}
                        {w.inn ? ` · ИНН ${w.inn}` : ""}
                      </div>
                    </div>

                    <div className="text-xs tabular-nums">
                      <div className="font-medium text-[#111111]">
                        {Math.round(w.confirmedHours * 10) / 10} ч подтверждено
                      </div>
                      <div className="text-[11px] font-light text-black/45">
                        {w.shiftsCount} смен всего
                      </div>
                    </div>

                    <div className="text-sm font-medium text-[#3F6212] tabular-nums">
                      <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                        Оплачено:
                      </span>
                      {formatRub(Math.round(w.paidAmount))} ₽
                    </div>

                    <div className="text-sm font-semibold text-[#111111] tabular-nums">
                      <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                        К выплате:
                      </span>
                      {formatRub(Math.round(w.toPayAmount))} ₽
                    </div>

                    <div className="text-sm font-light text-black/60 lg:text-right tabular-nums">
                      <span className="lg:hidden text-xs font-light text-black/45 mr-1.5">
                        На сверке:
                      </span>
                      {formatRub(Math.round(w.pendingAmount))} ₽
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

      {/* ВКЛАДКА 2: НАЧИСЛЕНИЯ ПО СМЕНАМ И СОТРУДНИКАМ */}
      {tab === "accruals" &&
        (filteredAccruals.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
            <p className="text-base font-medium text-[#111111] mb-1">Начислений по фильтру нет</p>
            <p className="text-sm font-light text-black/50 max-w-md mx-auto">
              Сбросьте фильтр статуса или дождитесь закрытия смен отелем.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden md:block rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
              <div className="grid grid-cols-[1.8fr_1.2fr_0.9fr_0.8fr_0.9fr_1fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                <span>Сотрудник и смена</span>
                <span>Отель и ЦФО</span>
                <span>Дата и часы</span>
                <span>Ставка</span>
                <span>Сумма</span>
                <span className="text-right">Статус (авто)</span>
              </div>
              <div className="divide-y divide-black/[0.05]">
                {filteredAccruals.map((row) => {
                  const st = accrualStatusPill(row.payoutState);
                  return (
                    <div
                      key={row.id}
                      className="grid grid-cols-[1.8fr_1.2fr_0.9fr_0.8fr_0.9fr_1fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-medium text-[#111111] truncate">
                            {row.workerName}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium ${taxStatusBadge(row.workerTaxStatus).cls}`}
                          >
                            {taxStatusBadge(row.workerTaxStatus).label}
                          </span>
                        </div>
                        <div className="text-xs font-light text-black/50 truncate">
                          {row.positionName} · {row.shiftTitle}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#4F46E5] truncate">
                          {row.hotelName}
                        </div>
                        {row.departmentName && (
                          <div className="text-[11px] font-light text-black/45 truncate">
                            {row.departmentName}
                          </div>
                        )}
                      </div>

                      <div className="text-xs tabular-nums">
                        <div className="text-[#111111]">{row.dateLabel}</div>
                        <div className="text-[11px] font-light text-black/45">
                          {row.hours} ч {row.isFactHours ? "факт" : "план"}
                        </div>
                      </div>

                      <div className="text-xs font-medium text-[#111111] tabular-nums">
                        {formatRub(row.hourlyRate)} ₽/ч
                      </div>

                      <div className="text-sm font-medium text-[#111111] tabular-nums">
                        {formatRub(row.grossAmount)} ₽
                      </div>

                      <div className="flex justify-end">
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mobile карточки начислений */}
            <div className="md:hidden space-y-3">
              {filteredAccruals.map((row) => {
                const st = accrualStatusPill(row.payoutState);
                return (
                  <div
                    key={row.id}
                    className="rounded-[20px] bg-white border border-black/[0.08] p-4 shadow-[0_4px_14px_rgba(0,0,0,0.03)] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-[#111111] truncate">
                          {row.workerName}
                        </div>
                        <div className="text-xs font-light text-black/50 truncate">
                          {row.hotelName} · {row.positionName}
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-black/[0.05] text-xs tabular-nums">
                      <span className="font-light text-black/55">
                        {row.dateLabel} · {row.hours} ч × {formatRub(row.hourlyRate)} ₽
                      </span>
                      <span className="text-sm font-medium text-[#111111]">
                        {formatRub(row.grossAmount)} ₽
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ))}

      {/* ВКЛАДКА 3: ДОКУМЕНТЫ И УПД */}
      {tab === "documents" && (
        <div className="space-y-6">
          {/* 3.1. Ежемесячные закрывающие документы от Horeca.tech на комиссию сервиса (5%) */}
          <div className="space-y-2.5">
            <div>
              <h2 className="text-base font-medium text-[#111111]">
                Документы от Horeca.tech (комиссия сервиса 5%)
              </h2>
              <p className="text-xs font-light text-black/55 mt-0.5">
                Отчёт агента и УПД (PDF + XML ФНС 5.03) формируются автоматически 1-го числа каждого месяца за закрытые смены прошлого месяца.
              </p>
            </div>

            {settlements.length === 0 ? (
              <div className="rounded-[20px] bg-[#F4F4F5] py-8 px-6 text-center text-xs text-black/55">
                Ежемесячных пакетов по комиссии пока нет — первый сформируется автоматически 1-го числа следующего месяца после закрытых смен.
              </div>
            ) : (
              <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
                <div className="hidden md:grid grid-cols-[1.4fr_1fr_1fr_1.6fr] gap-3 bg-[#111111] px-5 py-3 text-[12px] font-medium text-white">
                  <span>Период и номер</span>
                  <span>Оборот (100%)</span>
                  <span>Комиссия сервиса</span>
                  <span className="text-right">Отчёт и УПД</span>
                </div>
                <div className="divide-y divide-black/[0.05]">
                  {settlements.map((s) => (
                    <div
                      key={s.id}
                      className="px-5 py-4 grid md:grid-cols-[1.4fr_1fr_1fr_1.6fr] gap-3 items-center hover:bg-[#FAFAFB]"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#111111] flex items-center gap-2 flex-wrap">
                          <span>{s.monthLabel}</span>
                          {s.edoSentLabel ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFCCB] px-2 py-0.5 text-[11px] font-medium text-[#3F6212]">
                              <CheckCircle2 className="w-3 h-3" />
                              ЭДО {s.edoSentLabel}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2 py-0.5 text-[11px] font-medium text-black/60">
                              <Clock className="w-3 h-3" />
                              Сформирован
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-light text-black/50 mt-0.5 tabular-nums">
                          {s.docNumber} · УПД {s.updNumber}
                        </div>
                      </div>

                      <div className="text-xs tabular-nums">
                        <div className="font-medium text-[#111111]">
                          {formatRub(Math.round(s.grossAmountRub))} ₽
                        </div>
                        <div className="text-[11px] font-light text-black/45">
                          {s.shiftsCount} смен · {s.confirmedHours} ч
                        </div>
                      </div>

                      <div className="text-xs tabular-nums">
                        <div className="font-semibold text-[#111111]">
                          {s.commissionAmountRub.toLocaleString("ru-RU", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          ₽ ({s.commissionPct}%)
                        </div>
                        <div className="text-[11px] font-light text-black/45">
                          в т.ч. НДС {s.commissionVatPct}%:{" "}
                          {s.commissionVatRub.toLocaleString("ru-RU", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{" "}
                          ₽
                        </div>
                      </div>

                      <div className="flex md:justify-end items-center gap-2 flex-wrap">
                        <a
                          href={`/api/agency/settlements/${s.id}/report`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Отчёт (PDF)
                        </a>
                        <a
                          href={`/api/agency/settlements/${s.id}/upd?format=pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          УПД (PDF)
                        </a>
                        <a
                          href={`/api/agency/settlements/${s.id}/upd?format=xml`}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2C2C2E] transition-colors"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          XML 5.03
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3.2. Закрывающие документы HR-агентства для отелей (100% + НДС агентства) */}
          <div className="space-y-2.5">
            <div>
              <h2 className="text-base font-medium text-[#111111]">
                Документы HR-агентства для отелей (100% услуг персонала)
              </h2>
              <p className="text-xs font-light text-black/55 mt-0.5">
                УПД (PDF и XML ФНС 5.03 для Диадок) и табель для 1С по подтверждённым часам для каждого отеля.
              </p>
            </div>

            {hotels.length === 0 ? (
              <div className="rounded-[20px] bg-[#F4F4F5] py-12 px-6 text-center space-y-3">
                <p className="text-sm font-light text-black/60">
                  Закрывающие документы и УПД появятся после первых смен с отелями.
                </p>
                <Link
                  href="/agency/shifts"
                  className="inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
                >
                  Открыть смены
                </Link>
              </div>
            ) : (
              <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
                <div className="hidden md:grid grid-cols-[1.5fr_0.95fr_0.95fr_1.6fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                  <span>Отель и договор</span>
                  <span>Параметры ЭДО</span>
                  <span>Подтверждено за период</span>
                  <span className="text-right">Закрывающие документы</span>
                </div>
                <div className="divide-y divide-black/[0.05]">
                  {hotels.map((h) => (
                    <div
                      key={h.hotelId}
                      className="px-5 py-4 grid md:grid-cols-[1.5fr_0.95fr_0.95fr_1.6fr] gap-3 items-center hover:bg-[#FAFAFB]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-full bg-[#EEF2FF] text-[#4338CA] inline-flex items-center justify-center shrink-0">
                          <Building2 className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-[#111111] truncate">
                            {h.hotelName}
                          </div>
                          <div className="text-xs font-light text-black/50">
                            Договор {h.contractNumber || "—"}
                            {h.contractDate ? ` от ${h.contractDate}` : ""}
                          </div>
                        </div>
                      </div>

                      <div className="text-xs font-light text-black/60">
                        НДС {h.vatRate}% · комиссия {h.commissionPct}% · оплата {h.paymentDays} дн.
                      </div>

                      <div className="text-xs tabular-nums">
                        <div className="font-medium text-[#111111]">
                          {Math.round(h.confirmedHours * 10) / 10} ч · {formatRub(h.totalWithVat)} ₽
                        </div>
                        <div className="text-[11px] font-light text-black/45">{monthLabel}</div>
                      </div>

                      <div className="flex md:justify-end items-center gap-2 flex-wrap">
                        {h.confirmedHours > 0 ? (
                          <>
                            <a
                              href={`/api/hr/export-upd?clientOrgId=${h.hotelId}&from=${monthFrom}&to=${monthTo}&format=pdf`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              УПД (PDF)
                            </a>
                            <a
                              href={`/api/hr/export-upd?clientOrgId=${h.hotelId}&from=${monthFrom}&to=${monthTo}`}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2C2C2E] transition-colors"
                            >
                              <FileCode2 className="w-3.5 h-3.5" />
                              XML 5.03
                            </a>
                            <a
                              href={`/api/hr/export-1c?clientOrgId=${h.hotelId}&from=${monthFrom}&to=${monthTo}`}
                              className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              Реестр 1С
                            </a>
                          </>
                        ) : (
                          <span className="text-xs font-light text-black/40">
                            Нет подтверждённых часов
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
