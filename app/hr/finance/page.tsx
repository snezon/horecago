import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Wallet,
  Receipt,
  FileText,
  Building2,
  CheckCircle2,
  AlertCircle,
  FileCode2,
  ArrowRight,
  CreditCard,
  Clock,
  RefreshCw,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { DIRECT_PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import {
  formatRub,
  mskMonthBounds,
  mskYmd,
  parseMskDateEnd,
  parseMskDateStart,
} from "@/lib/datetime";
export const dynamic = "force-dynamic";

export default async function HotelFinancePage({
  searchParams,
}: {
  searchParams?: { from?: string; to?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=HR");
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const firstHalfFrom = monthBounds.firstYmd;
  const firstHalfTo = monthBounds.midEndYmd;
  const secondHalfFrom = monthBounds.secondStartYmd;
  const secondHalfTo = monthBounds.lastYmd;

  const from = parseMskDateStart(searchParams?.from) ?? monthBounds.start;
  const to = parseMskDateEnd(searchParams?.to) ?? monthBounds.end;
  const fromStr = mskYmd(from);
  const toStr = mskYmd(to);

  const ts = await buildHotelTimesheet({ orgId: ctx.org.id, from, to });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
            Оплата смен и закрывающие документы
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Финансы отеля</h1>
          <p className="text-sm text-ink-500 mt-1">
            Безналичная оплата закрытых смен с расчётного счёта: самостоятельным исполнителям (через Jump.Finance · чеки НПД + {DIRECT_PLATFORM_COMMISSION_PCT}% комиссия платформы по УПД) и HR-агентствам по УПД.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={`/api/hr/invoice?from=${fromStr}&to=${toStr}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary !py-2.5 !px-4 text-sm"
          >
            <FileText className="w-4 h-4" />
            Сформировать счёт на оплату с р/с
          </a>
          <Link href={`/hr/timesheet?from=${fromStr}&to=${toStr}`} className="btn-secondary !py-2.5 !px-4 text-sm">
            Открыть сверку
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* Фильтр периода */}
      <form method="get" className="card !p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-sm flex-wrap">
          <span className="text-ink-500">Период:</span>
          <input type="date" name="from" defaultValue={fromStr} className="input !py-1.5 text-sm w-40" />
          <span className="text-ink-400">—</span>
          <input type="date" name="to" defaultValue={toStr} className="input !py-1.5 text-sm w-40" />
          <button className="btn-secondary !py-1.5 !px-3 text-sm">Показать</button>
        </div>
        <div className="flex items-center gap-1.5 ml-auto">
          <a href={`/hr/finance?from=${firstHalfFrom}&to=${firstHalfTo}`} className="chip-default text-xs">
            1–15 числа
          </a>
          <a href={`/hr/finance?from=${secondHalfFrom}&to=${secondHalfTo}`} className="chip-default text-xs">
            16–конец мес.
          </a>
        </div>
      </form>

      {/* 4 KPI-карточки по Модели 1 */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Самостоятельным (чеки НПД)</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(Math.round(ts.directTotals.totalAmount))} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            К оплате сейчас: {formatRub(Math.round(ts.directTotals.unpaidAmount))} ₽
          </div>
        </div>

        <div className="card !p-4 border-[#C7D2FE] bg-[#EEF2FF]/45">
          <div className="text-xs uppercase text-[#3730A3]">
            Комиссия Horeca.tech ({DIRECT_PLATFORM_COMMISSION_PCT}%)
          </div>
          <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
            {formatRub(Math.round(ts.directTotals.platformCommission))} ₽
          </div>
          <div className="text-xs text-[#4338CA] mt-0.5">
            сверху по УПД / Акту от платформы
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Итого с р/с (прямые)</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(Math.round(ts.directTotals.hotelTotal))} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            Неоплачено: {formatRub(Math.round(ts.directTotals.unpaidHotelTotal))} ₽
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">HR-агентства (УПД с НДС)</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(Math.round(ts.agencyTotals.totalWithVat))} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            {ts.agencySummaries.length} агентств · {ts.agencyTotals.totalHours} ч
          </div>
        </div>
      </div>

      {/* Информационная плашка про безналичную оплату и автоматическую синхронизацию */}
      <div className="rounded-[20px] bg-[#F4F4F5] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-sm font-medium text-[#111111] flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#5250F7]" />
            Автоматическая синхронизация выплат (Банк API + Jump.Finance)
          </div>
          <p className="text-xs font-light text-black/65 max-w-2xl leading-relaxed">
            Бухгалтерия отеля оплачивает счёт с расчётного счёта юрлица (транзит на выплаты самозанятым + {DIRECT_PLATFORM_COMMISSION_PCT}% комиссия платформы). Статус «Выплачено» и чек НПД проставляются строго автоматически после подтверждения поступления от банка и проведения выплаты в Jump.Finance — ручной отметки нет.
          </p>
        </div>
        <a
          href={`/api/hr/invoice?from=${fromStr}&to=${toStr}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors shrink-0"
        >
          <FileText className="w-3.5 h-3.5" />
          Скачать счёт (PDF / печать)
        </a>
      </div>

      {/* Контур 1: Оплата самостоятельным исполнителям */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-[#5250F7]" />
          <h2 className="section-title">Оплата самостоятельным исполнителям (Модель 1)</h2>
        </div>

        {ts.directWorkers.length === 0 ? (
          <div className="card text-center py-10 text-sm text-ink-500">
            За выбранный период нет закрытых смен самостоятельных исполнителей к оплате.
          </div>
        ) : (
          <div className="space-y-4">
            {ts.directWorkers.map((w) => {
              const unpaidShifts = w.shifts.filter((s) => s.payoutStatus !== "PAID");
              const unpaidHotelSum = unpaidShifts.reduce((s, sh) => s + sh.hotelTotal, 0);

              return (
                <div key={w.workerId} className="card space-y-4">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-base text-ink-900">{w.workerName}</h3>
                        {w.workerNpdStatus === "ACTIVE" ? (
                          <span className="badge-success">НПД активен</span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                            НПД не подтверждён
                          </span>
                        )}
                        {w.payoutRequisitesReady ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                            <Wallet className="w-3 h-3" />
                            {w.payoutRequisitesSummary ?? "Реквизиты Jump готовы"}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFF1F2] text-[#9F1239] text-xs font-medium">
                            <AlertCircle className="w-3 h-3" />
                            Исполнитель ещё не заполнил реквизиты Jump
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-500 flex flex-wrap gap-x-3 gap-y-0.5">
                        {w.workerInn && <span>ИНН {w.workerInn}</span>}
                        {w.workerPhone && <span>{w.workerPhone}</span>}
                        <span>· {w.totalHours} ч ({w.shiftsCount} смен)</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-xs text-ink-500">
                        Исполнителю {formatRub(Math.round(w.totalAmount))} ₽ + {DIRECT_PLATFORM_COMMISSION_PCT}% ({formatRub(Math.round(w.platformCommission))} ₽)
                      </div>
                      <div className="text-lg font-bold text-ink-900 tabular-nums">
                        Итого с р/с: {formatRub(Math.round(w.hotelTotal))} ₽
                      </div>
                      {unpaidShifts.length > 0 ? (
                        <div className="text-xs text-[#4338CA] mt-0.5 tabular-nums">
                          Ожидает оплаты по счёту: {formatRub(Math.round(unpaidHotelSum))} ₽
                        </div>
                      ) : (
                        <div className="text-xs text-[#3F6212] mt-0.5">
                          Все смены подтверждены Jump.Finance
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                          <th className="py-2 pr-3">Дата</th>
                          <th className="py-2 pr-3">Смена</th>
                          <th className="py-2 pr-3 text-right">Часы</th>
                          <th className="py-2 pr-3 text-right">Исполнителю (чек НПД)</th>
                          <th className="py-2 pr-3 text-right">Комиссия {DIRECT_PLATFORM_COMMISSION_PCT}% (УПД)</th>
                          <th className="py-2 pr-3 text-right">Итого с р/с</th>
                          <th className="py-2 text-right">Статус (Jump / Банк)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink-100">
                        {w.shifts.map((sh) => {
                          const isPaid = sh.payoutStatus === "PAID";
                          const isProcessing = sh.payoutStatus === "PROCESSING";
                          return (
                            <tr key={sh.applicationId}>
                              <td className="py-2.5 pr-3 whitespace-nowrap text-ink-700">
                                {sh.date.toLocaleDateString("ru-RU", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  year: "numeric",
                                })}
                              </td>
                              <td className="py-2.5 pr-3">
                                <span className="font-medium text-ink-900">{sh.positionName}</span>
                                <span className="text-ink-400"> · {sh.departmentName}</span>
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums">{sh.actualHours} ч</td>
                              <td className="py-2.5 pr-3 text-right tabular-nums">
                                {formatRub(Math.round(sh.amount))} ₽
                              </td>
                              <td className="py-2.5 pr-3 text-right text-[#4338CA] tabular-nums">
                                {formatRub(Math.round(sh.platformCommission))} ₽
                              </td>
                              <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                                {formatRub(Math.round(sh.hotelTotal))} ₽
                              </td>
                              <td className="py-2.5 text-right">
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Выплачено · чек НПД
                                  </span>
                                ) : isProcessing ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    В обработке Jump.Finance
                                  </span>
                                ) : (
                                  <span
                                    title="Статус обновится автоматически после оплаты счёта с р/с и подтверждения выплаты в Jump.Finance"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium"
                                  >
                                    <Clock className="w-3.5 h-3.5" />
                                    Ожидает оплаты · Jump
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Контур 2: HR-агентства (УПД) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#5250F7]" />
            <h2 className="section-title">Оплата HR-агентствам по УПД</h2>
          </div>
          <Link
            href={`/hr/timesheet?from=${fromStr}&to=${toStr}&scope=agencies`}
            className="text-xs font-medium text-[#4F46E5] hover:underline"
          >
            Сверить УПД (ZIP / XML) →
          </Link>
        </div>

        {ts.agencySummaries.length === 0 ? (
          <div className="card text-center py-8 text-sm text-ink-500">
            За выбранный период нет начислений по HR-агентствам.
          </div>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2 pr-3">Агентство</th>
                  <th className="py-2 pr-3 text-right">Часы</th>
                  <th className="py-2 pr-3 text-right">Без НДС</th>
                  <th className="py-2 pr-3 text-right">С НДС</th>
                  <th className="py-2 text-right">УПД Диадок</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {ts.agencySummaries.map((ag) => (
                  <tr key={ag.agencyId ?? ag.agencyName}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-ink-900">{ag.agencyName}</div>
                      <div className="text-xs text-ink-500">
                        {ag.agencyInn ? `ИНН ${ag.agencyInn}` : ""}
                        {ag.contractNumber ? ` · Договор № ${ag.contractNumber}` : ""}
                        {` · НДС ${ag.vatRate}% · отсрочка ${ag.paymentDays} дн.`}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{ag.totalHours} ч</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatRub(Math.round(ag.subtotal))} ₽
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                      {formatRub(Math.round(ag.totalWithVat))} ₽
                    </td>
                    <td className="py-2.5 text-right">
                      {ag.agencyId && (
                        <a
                          href={`/api/hr/export-upd?from=${fromStr}&to=${toStr}&agencyId=${ag.agencyId}`}
                          className="inline-flex items-center gap-1 rounded-full border border-black/15 px-3 py-1 text-xs font-medium text-[#111111] hover:bg-[#F4F4F5]"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          УПД XML
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
