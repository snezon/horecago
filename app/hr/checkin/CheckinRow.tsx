"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Star, AlertCircle, Clock, Wallet } from "lucide-react";
import { netAfterCommission, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance-shared";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { checkInWorker, markWorkerNoShow, confirmCheckoutAndRate } from "./actions";

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function formatHm(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function calcHoursBetweenHm(startHm: string, endHm: string): number | null {
  const s = /^(\d{2}):(\d{2})$/.exec(startHm.trim());
  const e = /^(\d{2}):(\d{2})$/.exec(endHm.trim());
  if (!s || !e) return null;
  let diffMin = Number(e[1]) * 60 + Number(e[2]) - (Number(s[1]) * 60 + Number(s[2]));
  if (diffMin <= 0) diffMin += 24 * 60;
  return Math.round((diffMin / 60) * 100) / 100;
}

export interface CheckinItemProps {
  id: string;
  workerName: string;
  initials: string;
  positionName: string;
  departmentName: string;
  timeRange: string;
  dateLabel: string;
  plannedHours: number;
  actualHours: number;
  maxAllowedHours?: number;
  canCheckIn?: boolean;
  canMarkNoShow?: boolean;
  isLockedPayout?: boolean;
  lateMinutes: number;
  kind?: string;
  checkedInTime: string | null;
  checkedInIso?: string;
  checkedOutTime?: string | null;
  plannedEndTime?: string;
  isDone: boolean;
  outcome: string | null;
  rating: number | null;
  listStatus: string;
  note: string | null;
  anomalyLabel: string | null;
  mode: "ARRIVAL" | "CLOSE" | "DONE";
  isDirectWorker?: boolean;
  hourlyRate?: number;
  commissionPct?: number;
  hotelWalletBalanceRub?: number;
}

export function CheckinBoardClient({
  step,
  arrivalItems,
  closeItems,
  doneItems,
  departments,
  myDepartment,
  canSeeBudget = true,
  confirmedHours,
  confirmedBudgetLabel,
}: {
  step: string;
  arrivalItems: CheckinItemProps[];
  closeItems: CheckinItemProps[];
  doneItems: CheckinItemProps[];
  departments: string[];
  myDepartment?: string | null;
  canSeeBudget?: boolean;
  confirmedHours: number;
  confirmedBudgetLabel: string;
}) {
  const router = useRouter();
  const initialDept =
    myDepartment && departments.includes(myDepartment) ? myDepartment : "ALL";
  const [deptFilter, setDeptFilter] = useState<string>(initialDept);

  const byDept = (list: CheckinItemProps[]) =>
    deptFilter === "ALL" ? list : list.filter((i) => i.departmentName === deptFilter);

  const filteredArrival = byDept(arrivalItems);
  const filteredClose = byDept(closeItems);
  const filteredDone = byDept(doneItems);

  const totalCount = filteredArrival.length + filteredClose.length + filteredDone.length;
  const donePct = totalCount > 0 ? Math.round((filteredDone.length / totalCount) * 100) : 0;

  const currentItems =
    step === "arrival" ? filteredArrival : step === "close" ? filteredClose : filteredDone;

  const headingByStep: Record<string, { title: string; subtitle: string }> = {
    arrival: {
      title: "Кто вышел на смену",
      subtitle: "Нажмите «Пришёл», когда сотрудник появился на объекте.",
    },
    close: {
      title: "Закройте отработанные смены",
      subtitle: "Подтвердите часы и поставьте оценку — данные сразу уйдут в табель и УПД.",
    },
    done: {
      title: "Подтверждённые смены",
      subtitle: "Эти часы уже учтены в табеле 1С и УПД Диадока.",
    },
  };
  const currentHeading = headingByStep[step] ?? headingByStep.arrival!;

  return (
    <div className="max-w-4xl mx-auto pt-4 space-y-8">
      {/* Воздушная шапка с лёгкой типографикой */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <h1 className="text-3xl font-medium tracking-[-0.025em] text-[#111111]">
            {currentHeading.title}
          </h1>
          <p className="text-[15px] font-light text-[#555555]">{currentHeading.subtitle}</p>
        </div>

        <div className="px-4 py-2 rounded-full bg-[#F4F4F5] text-xs font-medium text-[#111111]">
          В табеле: <span className="text-[#3F6212] font-semibold">{confirmedHours} ч</span>
          {canSeeBudget && (
            <>
              {" "}· <span>{confirmedBudgetLabel} ₽</span>
            </>
          )}
        </div>
      </div>

      {/* Плоские табы с подчёркиванием прямо на белом фоне — без вложенных пилюль */}
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap border-b border-black/[0.08]">
          <div className="flex items-center gap-6 overflow-x-auto">
            {[
              { id: "arrival", label: "Приход", count: filteredArrival.length },
              {
                id: "close",
                label: "Закрыть смену",
                count: filteredClose.length,
                alert: filteredClose.some((i) => Boolean(i.anomalyLabel)),
              },
              { id: "done", label: "Готово", count: filteredDone.length },
            ].map((t) => {
              const active = step === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => router.push(`/hr/checkin?step=${t.id}`)}
                  className={`relative inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
                    active
                      ? "border-[#111111] text-[#111111] font-medium"
                      : "border-transparent text-black/45 hover:text-[#111111] font-normal"
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`text-xs tabular-nums ${
                      t.alert
                        ? "text-[#BE185D] font-medium"
                        : active
                          ? "text-black/50"
                          : "text-black/35"
                    }`}
                  >
                    {t.count}
                  </span>
                  {t.alert && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F43F5E]" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-4 pb-3 text-xs text-black/50 flex-wrap">
            {departments.length > 1 && (
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                aria-label="Фильтр по службе"
                className="bg-transparent border-0 py-0.5 pr-4 pl-0 text-xs text-[#111111] font-medium focus:outline-none cursor-pointer"
              >
                <option value="ALL">Все службы ({arrivalItems.length + closeItems.length + doneItems.length})</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
            <div className="flex items-center gap-2.5">
              <span className="font-light">Закрыто {donePct}%</span>
              <div className="w-20 h-1.5 rounded-full bg-black/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#A3D133] transition-all duration-500"
                  style={{ width: `${donePct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Белая таблица с индиго-шапкой прямо на белом холсте — без лишней серой обёртки */}
        <div className="bg-white rounded-[20px] border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
          <div className="bg-[#5250F7] text-white px-5 py-3 hidden sm:grid grid-cols-[1.6fr,1.4fr,0.9fr,auto] gap-4 text-xs font-medium">
            <span>Сотрудник</span>
            <span>Служба и смена</span>
            <span>Статус</span>
            <span className="text-right">Действие</span>
          </div>

          {currentItems.length === 0 ? (
            <div className="p-12 text-center text-sm font-light text-black/50">
              В этом разделе сейчас нет открытых задач.
            </div>
          ) : (
            <ul className="divide-y divide-black/[0.06]">
              {currentItems.map((item) => (
                <ReferenceCheckinRow key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function ReferenceCheckinRow({ item }: { item: CheckinItemProps }) {
  const hasAnomaly = Boolean(
    item.anomalyLabel && item.mode !== "DONE" && item.outcome !== "NO_SHOW",
  );
  const [expanded, setExpanded] = useState(hasAnomaly);
  const [rating, setRating] = useState(item.rating ?? 5);
  const [listStatus, setListStatus] = useState(item.listStatus || "NONE");
  const [hoursVal, setHoursVal] = useState(
    String(
      item.outcome === "NO_SHOW"
        ? 0
        : hasAnomaly
          ? item.plannedHours
          : item.actualHours,
    ),
  );
  const [noteVal, setNoteVal] = useState(item.note ?? "");
  const [checkoutTimeVal, setCheckoutTimeVal] = useState(
    item.checkedOutTime ?? item.plannedEndTime ?? "",
  );
  const [closeMode, setCloseMode] = useState<"fact" | "full" | "manual">(
    item.mode === "DONE" ? "manual" : "full",
  );
  const [formError, setFormError] = useState<string | null>(null);
  const maxAllowed = item.maxAllowedHours ?? 240;
  const canCheckIn = item.canCheckIn ?? true;
  const canMarkNoShow = item.canMarkNoShow ?? true;
  const isLockedPayout = item.isLockedPayout ?? false;
  const isHourly = (item.kind ?? "HOURLY") !== "DAILY";

  const applyFactNow = () => {
    const now = new Date();
    const nowHm = formatHm(now);
    setCheckoutTimeVal(nowHm);
    if (item.checkedInIso) {
      const startMs = new Date(item.checkedInIso).getTime();
      const diffMin = Math.max(0, Math.round((now.getTime() - startMs) / 60_000));
      const factH = Math.max(0.1, Math.round((diffMin / 60) * 100) / 100);
      setHoursVal(String(Math.min(maxAllowed, factH)));
    }
    setCloseMode("fact");
    setFormError(null);
  };

  const applyFullShift = () => {
    setHoursVal(String(item.plannedHours));
    setCheckoutTimeVal(item.plannedEndTime ?? "");
    setCloseMode("full");
    setFormError(null);
  };

  const handleCheckoutTimeChange = (nextTime: string) => {
    setCheckoutTimeVal(nextTime);
    setCloseMode("manual");
    setFormError(null);
    if (isHourly && item.checkedInTime && nextTime) {
      const calc = calcHoursBetweenHm(item.checkedInTime, nextTime);
      if (calc !== null && calc <= maxAllowed) {
        setHoursVal(String(calc));
      }
    }
  };

  // Синхронизируем локальный ввод при серверном обновлении строки (revalidatePath)
  useEffect(() => {
    setRating(item.rating ?? 5);
    setListStatus(item.listStatus || "NONE");
    setHoursVal(
      String(
        item.outcome === "NO_SHOW"
          ? 0
          : hasAnomaly
            ? item.plannedHours
            : item.actualHours,
      ),
    );
    setCheckoutTimeVal(item.checkedOutTime ?? item.plannedEndTime ?? "");
    setNoteVal(item.note ?? "");
  }, [
    item.id,
    item.rating,
    item.listStatus,
    item.outcome,
    item.plannedHours,
    item.actualHours,
    item.checkedOutTime,
    item.plannedEndTime,
    item.note,
    hasAnomaly,
  ]);

  return (
    <li className="transition-colors hover:bg-[#FAFAFC]">
      <div className="px-5 py-4 grid sm:grid-cols-[1.6fr,1.4fr,0.9fr,auto] gap-3 sm:gap-4 items-center">
        {/* Сотрудник */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${
              hasAnomaly
                ? "bg-[#FCE7F3] text-[#9D174D]"
                : item.mode === "DONE"
                  ? "bg-[#ECFCCB] text-[#3F6212]"
                  : "bg-[#EEF2FF] text-[#4338CA]"
            }`}
          >
            {item.initials}
          </div>
          <div className="min-w-0">
            <div className="font-medium text-sm text-[#111111] truncate">{item.workerName}</div>
            <div className="text-xs font-light text-black/50 truncate">{item.positionName}</div>
          </div>
        </div>

        {/* Служба и смена */}
        <div className="text-xs space-y-0.5">
          <div className="text-[#111111] font-normal">{item.departmentName}</div>
          <div className="text-black/45 font-light">
            {item.dateLabel} · {item.timeRange} ({item.plannedHours} ч)
          </div>
        </div>

        {/* Цветной статус-блок (в точности как в Compliance на референсе!) */}
        <div>
          {hasAnomaly ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FBCFE8] text-[#9D174D] text-[11px] font-medium">
              <AlertCircle className="w-3 h-3" />
              Аномалия
            </span>
          ) : item.mode === "DONE" ? (
            item.outcome === "NO_SHOW" ? (
              <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-black/[0.06] text-black/55 text-[11px] font-medium">
                Невыход
              </span>
            ) : (
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#A3D133] text-white text-[11px] font-semibold">
                  <Check className="w-3 h-3" />
                  {item.actualHours} ч{item.rating !== null ? ` · ★${item.rating}` : ""}
                </span>
                {item.checkedInTime && item.checkedOutTime && (
                  <div className="text-[10px] text-black/45 tabular-nums">
                    {item.checkedInTime}–{item.checkedOutTime}
                  </div>
                )}
              </div>
            )
          ) : item.checkedInTime ? (
            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#FEF3C7] text-[#92400E] text-[11px] font-medium">
              С {item.checkedInTime}
            </span>
          ) : (
            <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#EEF2FF] text-[#4338CA] text-[11px] font-medium">
              Ожидается
            </span>
          )}
        </div>

        {/* Ровно ОДНО главное действие */}
        <div className="flex items-center sm:justify-end gap-2">
          {item.mode === "ARRIVAL" && (
            <>
              <form action={markWorkerNoShow}>
                <input type="hidden" name="appId" value={item.id} />
                <SubmitButton
                  disabled={!canMarkNoShow}
                  pendingLabel="…"
                  title={
                    canMarkNoShow
                      ? "Отметить невыход"
                      : "Отметить невыход можно после времени начала смены"
                  }
                  className="text-xs font-light text-black/45 hover:text-[#E11D48] px-2 py-1.5 transition-colors disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  Не вышел
                </SubmitButton>
              </form>
              <form action={checkInWorker}>
                <input type="hidden" name="appId" value={item.id} />
                <SubmitButton
                  disabled={!canCheckIn}
                  pendingLabel="…"
                  title={
                    canCheckIn
                      ? "Отметить приход"
                      : "Отметить приход можно за 4 часа до начала смены"
                  }
                  className="px-5 py-2 rounded-full bg-[#111111] hover:bg-[#2A2A2A] text-white text-xs font-medium transition-all active:scale-[0.98] disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  Пришёл
                </SubmitButton>
              </form>
            </>
          )}

          {item.mode === "CLOSE" && (
            <button
              type="button"
              disabled={isLockedPayout}
              onClick={() => {
                setFormError(null);
                setExpanded((v) => !v);
              }}
              className={`px-5 py-2 rounded-full text-xs font-medium transition-all disabled:opacity-40 ${
                expanded
                  ? "bg-[#F4F4F5] text-[#111111]"
                  : "bg-[#111111] hover:bg-[#2A2A2A] text-white"
              }`}
            >
              {expanded ? "Свернуть" : "Закрыть смену"}
            </button>
          )}

          {item.mode === "DONE" && !isLockedPayout && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setExpanded((v) => !v);
              }}
              className="text-xs text-black/45 hover:text-black px-2 py-1 transition-colors"
            >
              {expanded ? "Скрыть" : "Изменить"}
            </button>
          )}
          {item.mode === "DONE" && isLockedPayout && (
            <span className="text-[11px] text-black/40 px-2 py-1">В оплате</span>
          )}
        </div>
      </div>

      {/* Предупреждение по аномалии Bruno */}
      {hasAnomaly && (
        <div className="mx-5 mb-3 px-3.5 py-2 rounded-xl bg-[#FFF1F2] text-xs text-[#9D174D] flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{item.anomalyLabel} — лишние часы не попадут в табель без вашего подтверждения.</span>
        </div>
      )}

      {/* Раскрываемая панель оценки и подтверждения часов */}
      {expanded && (
        <form
          action={async (fd) => {
            setFormError(null);
            const res = await confirmCheckoutAndRate(fd);
            if (res && !res.ok) {
              setFormError(res.error ?? "Не удалось сохранить часы");
              return;
            }
            setExpanded(false);
          }}
          className="px-5 py-4 bg-[#F8F8FA] border-t border-black/[0.05] space-y-3"
        >
          {formError && (
            <div className="rounded-xl bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]">
              {formError}
            </div>
          )}
          <div className="space-y-3">
            <input type="hidden" name="appId" value={item.id} />
            <input type="hidden" name="rating" value={rating} />
            <input type="hidden" name="listStatus" value={listStatus} />
            <input type="hidden" name="lateMinutes" value={item.lateMinutes} />

            {/* Быстрый выбор режима закрытия смены */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-black/[0.06]">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={applyFactNow}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    closeMode === "fact"
                      ? "bg-[#111111] text-white border-[#111111]"
                      : "bg-white text-[#111111] border-black/15 hover:bg-black/[0.04]"
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  Закрыть по факту (сейчас)
                </button>
                <button
                  type="button"
                  onClick={applyFullShift}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    closeMode === "full"
                      ? "bg-[#111111] text-white border-[#111111]"
                      : "bg-white text-[#111111] border-black/15 hover:bg-black/[0.04]"
                  }`}
                >
                  Полная смена ({item.plannedHours} ч)
                </button>
              </div>
              <span className="text-[11px] text-black/50 tabular-nums">
                {item.checkedInTime ? `Пришёл в ${item.checkedInTime} · ` : ""}
                план {item.timeRange} ({item.plannedHours} ч)
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-black/65">
                  <span>Ушёл в:</span>
                  <input
                    name="checkoutTime"
                    type="time"
                    value={checkoutTimeVal}
                    onChange={(e) => handleCheckoutTimeChange(e.target.value)}
                    className="w-28 px-2.5 py-1.5 rounded-xl border border-black/12 bg-white text-center text-sm font-medium text-[#111]"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs text-black/65">
                  <span>Часы:</span>
                  <input
                    name="actualHours"
                    type="number"
                    required
                    step="any"
                    min="0"
                    max={maxAllowed}
                    value={hoursVal}
                    onChange={(e) => {
                      setHoursVal(e.target.value);
                      setCloseMode("manual");
                    }}
                    className="w-20 px-2.5 py-1.5 rounded-xl border border-black/12 bg-white text-center text-sm font-medium text-[#111]"
                  />
                </label>

                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRating(n)}
                      className="p-1 transition-transform hover:scale-125"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          n <= rating ? "fill-[#F59E0B] text-[#F59E0B]" : "text-black/20"
                        }`}
                      />
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1 p-1 rounded-full bg-white border border-black/[0.08] text-[11px]">
                  {[
                    { v: "NONE", l: "Обычный" },
                    { v: "TOP", l: "В Топ" },
                    { v: "BLACKLIST", l: "В ЧС" },
                  ].map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => setListStatus(opt.v)}
                      className={`px-3 py-1 rounded-full font-medium transition-colors ${
                        listStatus === opt.v
                          ? opt.v === "TOP"
                            ? "bg-[#A3D133] text-white"
                            : opt.v === "BLACKLIST"
                              ? "bg-[#111111] text-white"
                              : "bg-[#EEF2FF] text-[#4338CA]"
                          : "text-black/50 hover:text-black"
                      }`}
                    >
                      {opt.l}
                    </button>
                  ))}
                </div>
                <input
                  name="note"
                  type="text"
                  value={noteVal}
                  onChange={(e) => setNoteVal(e.target.value)}
                  placeholder="Комментарий (напр. ушёл раньше)"
                  className="w-56 px-3 py-1.5 rounded-xl border border-black/12 bg-white text-xs text-[#111] placeholder:text-black/35"
                />
              </div>

              <SubmitButton
                pendingLabel="Сохраняем…"
                className="px-6 py-2 rounded-full bg-[#4F46E5] hover:bg-[#4338CA] text-white text-xs font-medium transition-all disabled:opacity-55"
              >
                {item.isDirectWorker && item.mode === "CLOSE"
                  ? "Закрыть и отправить выплату"
                  : "Подтвердить в табель"}
              </SubmitButton>
            </div>

            {(() => {
              const parsedHours = Number(String(hoursVal).replace(",", "."));
              const validHours = Number.isFinite(parsedHours) && parsedHours > 0 ? parsedHours : 0;
              const rate = item.hourlyRate ?? 0;
              const pct = item.commissionPct ?? PLATFORM_COMMISSION_PCT;
              const walletDebitRub =
                validHours > 0 && rate > 0 ? Math.round(validHours * rate) : 0;
              const workerNetRub =
                validHours > 0 && rate > 0
                  ? Math.round(netAfterCommission(validHours * rate, pct))
                  : 0;
              const walletRub = item.hotelWalletBalanceRub ?? 0;

              if (item.isDirectWorker && validHours > 0 && walletDebitRub > 0 && !isLockedPayout) {
                const enoughWallet = walletRub >= walletDebitRub;
                return (
                  <div className="rounded-xl bg-[#F4F4F5] px-3.5 py-2.5 text-xs text-black/70 flex items-start gap-2">
                    <Wallet className="w-4 h-4 text-black/50 shrink-0 mt-0.5" />
                    <div>
                      {enoughWallet ? (
                        <>
                          После закрытия смены автоматически сформируется выплата исполнителю через Jump.Finance — с кошелька отеля спишется{" "}
                          <b className="tabular-nums text-[#111111]">{walletDebitRub.toLocaleString("ru-RU")} ₽</b>{" "}
                          <span className="text-black/50 tabular-nums">
                            (на карту исполнителю {workerNetRub.toLocaleString("ru-RU")} ₽, чек НПД на {walletDebitRub.toLocaleString("ru-RU")} ₽ · баланс кошелька: {walletRub.toLocaleString("ru-RU")} ₽)
                          </span>
                          . После отправки выплаты отменить закрытие будет нельзя.
                        </>
                      ) : (
                        <>
                          После закрытия смены сформируется автовыплата через Jump.Finance: списание с кошелька отеля{" "}
                          <b className="tabular-nums text-[#111111]">{walletDebitRub.toLocaleString("ru-RU")} ₽</b>{" "}
                          (исполнителю на карту {workerNetRub.toLocaleString("ru-RU")} ₽). Сейчас на кошельке{" "}
                          <b className="tabular-nums text-[#111111]">{walletRub.toLocaleString("ru-RU")} ₽</b> — деньги спишутся и уйдут исполнителю автоматически после пополнения кошелька.
                        </>
                      )}
                    </div>
                  </div>
                );
              }
              if (item.isDirectWorker === false && validHours > 0) {
                return (
                  <div className="rounded-xl bg-black/[0.04] px-3.5 py-2 text-[11px] text-black/60">
                    Сотрудник HR-агентства: подтверждённые часы попадут в сверку по УПД (постоплата, с кошелька отеля не списывается).
                  </div>
                );
              }
              return null;
            })()}
          </div>
        </form>
      )}
    </li>
  );
}
