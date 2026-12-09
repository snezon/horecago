"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileCode2, FileSpreadsheet, Building2, Check, RotateCcw } from "lucide-react";
import { formatRub } from "@/lib/datetime";
import { markHotelPayoutPaid, toggleApplicationPaid } from "./actions";

export interface AccrualRow {
  id: string;
  workerName: string;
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

interface Props {
  agencyName: string;
  accruals: AccrualRow[];
  hotels: HotelPayoutSummary[];
  monthFrom: string;
  monthTo: string;
  monthLabel: string;
  periodKey: string;
  periodOptions: Array<{ value: string; label: string }>;
}

type TabKey = "accruals" | "payouts" | "documents";
type StatusFilter = "ALL" | "TO_PAY" | "PAID" | "PENDING";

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

function ToggleRowPaidButton({
  applicationId,
  isPaid,
}: {
  applicationId: string;
  isPaid: boolean;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        const fd = new FormData();
        fd.set("applicationId", applicationId);
        fd.set("paid", isPaid ? "0" : "1");
        startTransition(async () => {
          await toggleApplicationPaid(fd);
        });
      }}
      className={
        isPaid
          ? "inline-flex items-center gap-1 text-[11px] font-normal text-black/45 hover:text-[#111111] transition-colors disabled:opacity-40"
          : "inline-flex items-center gap-1 rounded-full bg-[#111111] text-white px-3 py-1.5 text-[11px] font-medium hover:bg-[#2C2C2E] transition-colors disabled:opacity-40 whitespace-nowrap"
      }
      title={isPaid ? "Вернуть статус «К оплате»" : "Отметить смену как оплаченную"}
    >
      {isPaid ? (
        <>
          <RotateCcw className="w-3 h-3" />
          {pending ? "…" : "Снять"}
        </>
      ) : (
        <>
          <Check className="w-3 h-3" />
          {pending ? "…" : "Оплачено"}
        </>
      )}
    </button>
  );
}

function MarkHotelPaidButton({
  hotelId,
  allPaid,
  from,
  to,
}: {
  hotelId: string;
  allPaid: boolean;
  from: string;
  to: string;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        const fd = new FormData();
        fd.set("hotelId", hotelId);
        fd.set("paid", allPaid ? "0" : "1");
        fd.set("from", from);
        fd.set("to", to);
        startTransition(async () => {
          await markHotelPayoutPaid(fd);
        });
      }}
      className={
        allPaid
          ? "inline-flex items-center gap-1 rounded-full border border-black/15 bg-white text-black/60 hover:text-[#111111] px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
          : "inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors disabled:opacity-40 whitespace-nowrap"
      }
    >
      {allPaid ? (
        <>
          <RotateCcw className="w-3 h-3" />
          {pending ? "…" : "Снять оплату"}
        </>
      ) : (
        <>
          <Check className="w-3.5 h-3.5" />
          {pending ? "Сохраняем…" : "Отметить оплачено"}
        </>
      )}
    </button>
  );
}

export function AgencyFinanceBoard({
  agencyName,
  accruals,
  hotels,
  monthFrom,
  monthTo,
  monthLabel,
  periodKey,
  periodOptions,
}: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("payouts");
  const [hotelFilter, setHotelFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  const filteredAccruals = useMemo(() => {
    return accruals.filter((a) => {
      if (hotelFilter !== "ALL" && a.hotelId !== hotelFilter) return false;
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
  }, [accruals, hotelFilter, statusFilter]);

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
            Что начислено, что уже оплачено отелями и готовые УПД 5.03 для Диадока.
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
            Поступило от отелей
          </div>
        </div>

        <div className="lg:px-6">
          <div className="text-xs font-light text-black/50">Комиссия Horeca.tech</div>
          <div className="text-2xl font-medium text-[#111111] mt-1 tabular-nums">
            {formatRub(totals.totalCommission)} ₽
          </div>
          <div className="text-[11px] font-light text-black/45 mt-0.5">По условиям договоров</div>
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

      {/* Плоские табы + фильтры */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-black/[0.08]">
        <div className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              { key: "payouts", label: "Выплаты по отелям", count: hotels.length },
              { key: "accruals", label: "Начисления", count: accruals.length },
              { key: "documents", label: "Документы и УПД", count: hotels.length },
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

        {tab === "accruals" && (
          <div className="flex items-center gap-4 pb-2.5 flex-wrap">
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

      {/* ВКЛАДКА 1: ВЫПЛАТЫ ПО ОТЕЛЯМ (Начислено · Оплачено · К выплате · Статус · Действие) */}
      {tab === "payouts" &&
        (hotels.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center text-sm font-light text-black/55">
            Нет подключённых отелей для расчёта выплат.
          </div>
        ) : (
          <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="hidden lg:grid grid-cols-[1.6fr_0.95fr_0.9fr_0.95fr_0.95fr_1.15fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Отель и условия</span>
              <span>Начислено</span>
              <span>Оплачено</span>
              <span>К выплате</span>
              <span>Статус</span>
              <span className="text-right">Действие</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {hotels.map((h) => {
                const st = hotelStatusPill(h.paymentStatus);
                return (
                  <div
                    key={h.hotelId}
                    className="px-5 py-4 grid lg:grid-cols-[1.6fr_0.95fr_0.9fr_0.95fr_0.95fr_1.15fr] gap-3 items-center hover:bg-[#FAFAFB]"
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

                    <div>
                      <span
                        className={`inline-flex px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    <div className="flex lg:justify-end">
                      {h.paymentStatus === "EMPTY" ? (
                        <span className="text-xs font-light text-black/35">—</span>
                      ) : (
                        <MarkHotelPaidButton
                          hotelId={h.hotelId}
                          allPaid={h.paymentStatus === "PAID"}
                          from={monthFrom}
                          to={monthTo}
                        />
                      )}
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
              <div className="grid grid-cols-[1.7fr_1.15fr_0.85fr_0.75fr_0.85fr_0.9fr_0.95fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
                <span>Сотрудник и смена</span>
                <span>Отель и ЦФО</span>
                <span>Дата и часы</span>
                <span>Ставка</span>
                <span>Сумма</span>
                <span>Статус</span>
                <span className="text-right">Оплата</span>
              </div>
              <div className="divide-y divide-black/[0.05]">
                {filteredAccruals.map((row) => {
                  const st = accrualStatusPill(row.payoutState);
                  const canTogglePaid =
                    row.payoutState === "TO_PAY" || row.payoutState === "PAID";
                  return (
                    <div
                      key={row.id}
                      className="grid grid-cols-[1.7fr_1.15fr_0.85fr_0.75fr_0.85fr_0.9fr_0.95fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#111111] truncate">
                          {row.workerName}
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

                      <div>
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      </div>

                      <div className="flex justify-end">
                        {canTogglePaid ? (
                          <ToggleRowPaidButton
                            applicationId={row.id}
                            isPaid={row.payoutState === "PAID"}
                          />
                        ) : row.payoutState === "PROCESSING" ? (
                          <span className="text-[11px] font-light text-[#4338CA]">В процессе выплаты</span>
                        ) : row.payoutState === "NO_SHOW" ? (
                          <span className="text-[11px] font-light text-black/35">Не оплачивается</span>
                        ) : (
                          <span className="text-[11px] font-light text-black/35">Ждём чекин</span>
                        )}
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
                const canTogglePaid =
                  row.payoutState === "TO_PAY" || row.payoutState === "PAID";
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
                    {canTogglePaid && (
                      <div className="pt-1 flex justify-end">
                        <ToggleRowPaidButton
                          applicationId={row.id}
                          isPaid={row.payoutState === "PAID"}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ))}

      {/* ВКЛАДКА 3: ДОКУМЕНТЫ И УПД */}
      {tab === "documents" &&
        (hotels.length === 0 ? (
          <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center text-sm font-light text-black/55">
            Закрывающие документы появятся после подключения отеля.
          </div>
        ) : (
          <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
            <div className="hidden md:grid grid-cols-[1.6fr_1fr_1fr_1.4fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
              <span>Отель и договор</span>
              <span>Параметры ЭДО</span>
              <span>Подтверждено за период</span>
              <span className="text-right">Закрывающие документы</span>
            </div>
            <div className="divide-y divide-black/[0.05]">
              {hotels.map((h) => (
                <div
                  key={h.hotelId}
                  className="px-5 py-4 grid md:grid-cols-[1.6fr_1fr_1fr_1.4fr] gap-3 items-center hover:bg-[#FAFAFB]"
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
                          href={`/api/hr/export-upd?clientOrgId=${h.hotelId}&from=${monthFrom}&to=${monthTo}`}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2C2C2E] transition-colors"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          УПД XML 5.03
                        </a>
                        <a
                          href={`/api/hr/export-1c?clientOrgId=${h.hotelId}&from=${monthFrom}&to=${monthTo}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white text-[#111111] px-4 py-2 text-xs font-medium hover:bg-[#F4F4F5] transition-colors"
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
        ))}
    </div>
  );
}
