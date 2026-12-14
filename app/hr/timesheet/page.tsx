import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Download,
  FileCode2,
  FileSpreadsheet,
  Send,
  CheckCircle2,
  Building2,
  Receipt,
  UserCheck,
  Clock,
  RefreshCw,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { ContactsLocked } from "@/app/_components/ContactsLocked";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import {
  formatRub,
  mskMonthBounds,
  mskYmd,
  parseMskDateEnd,
  parseMskDateStart,
} from "@/lib/datetime";
import { UpdReconciler } from "./UpdReconciler";
import { BrunoImporter } from "./BrunoImporter";
import { sendMonthlyReportNowAction } from "./actions";

export const dynamic = "force-dynamic";

type ScopeTab = "all" | "agencies" | "direct";

export default async function TimesheetPage({
  searchParams,
}: {
  searchParams: {
    from?: string;
    to?: string;
    scope?: string;
    reportSent?: string;
    verifyRequired?: string;
  };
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

  const from = parseMskDateStart(searchParams.from) ?? monthBounds.start;
  const to = parseMskDateEnd(searchParams.to) ?? monthBounds.end;
  const fromStr = mskYmd(from);
  const toStr = mskYmd(to);

  const scope: ScopeTab =
    searchParams.scope === "agencies" || searchParams.scope === "direct"
      ? searchParams.scope
      : "all";

  const [ts, canExportPii] = await Promise.all([
    buildHotelTimesheet({ orgId: ctx.org.id, from, to }),
    canAccessSensitiveWorkerPii(user.id, ctx.org.id),
  ]);

  const showAgencies = scope === "all" || scope === "agencies";
  const showDirect = scope === "all" || scope === "direct";
  const grandTotal = Math.round(ts.agencyTotals.totalWithVat + ts.directTotals.hotelTotal);

  const scopeHref = (next: ScopeTab) => {
    const qs = new URLSearchParams({ from: fromStr, to: toStr });
    if (next !== "all") qs.set("scope", next);
    return `/hr/timesheet?${qs.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
            Сверка и закрывающие документы
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Сверка</h1>
          <p className="text-sm text-ink-500 mt-1">
            Единая сверка подтверждённых часов для расчёта с Horeca.tech: расшифровка по HR-агентствам (УПД) и самостоятельным исполнителям.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <form action={sendMonthlyReportNowAction}>
            <input type="hidden" name="from" value={fromStr} />
            <input type="hidden" name="to" value={toStr} />
            <button
              type="submit"
              className="btn-secondary !py-2.5 !px-4 text-sm"
              title="Отправить сводку за выбранный месяц HR и супервайзерам в Telegram и MAX"
            >
              <Send className="w-4 h-4" />
              Отчёт в Telegram / MAX
            </button>
          </form>
          {canExportPii ? (
            <a
              href={`/api/hr/export-1c?from=${fromStr}&to=${toStr}`}
              className="btn-primary !py-2.5 !px-4 text-sm"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Выгрузить табель Excel (1С)
            </a>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.06] text-black/45 px-4 py-2.5 text-sm cursor-not-allowed"
              title="Для выгрузки табеля с ПДн подтвердите почту или дождитесь верификации организации"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Excel 1С (нужна верификация)
            </span>
          )}
        </div>
      </div>

      {!canExportPii && <ContactsLocked />}

      {searchParams.reportSent !== undefined && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Отчёт за месяц отправлен команде отеля (получателей: {searchParams.reportSent}) в Telegram, MAX и раздел «Уведомления».
          </span>
        </div>
      )}

      {/* Фильтр периода с пресетами 1–15 и 16–31 */}
      <form method="get" className="card !p-4 flex flex-wrap items-center gap-3">
        {scope !== "all" && <input type="hidden" name="scope" value={scope} />}
        <div className="flex items-center gap-2 text-sm flex-wrap">
          <span className="text-ink-500">Период:</span>
          <input type="date" name="from" defaultValue={fromStr} className="input !py-1.5 text-sm !w-36 sm:!w-40" />
          <span className="text-ink-400">—</span>
          <input type="date" name="to" defaultValue={toStr} className="input !py-1.5 text-sm !w-36 sm:!w-40" />
          <button className="btn-secondary !py-1.5 !px-3 text-sm shrink-0">Показать</button>
        </div>
        <div className="flex items-center gap-1.5 ml-auto">
          <a
            href={`/hr/timesheet?from=${firstHalfFrom}&to=${firstHalfTo}${scope !== "all" ? `&scope=${scope}` : ""}`}
            className="chip-default text-xs"
          >
            1–15 числа
          </a>
          <a
            href={`/hr/timesheet?from=${secondHalfFrom}&to=${secondHalfTo}${scope !== "all" ? `&scope=${scope}` : ""}`}
            className="chip-default text-xs"
          >
            16–конец мес.
          </a>
        </div>
      </form>

      {/* Итоговые карточки с чётким разделением контуров */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Подтверждено часов</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{ts.totals.totalHours} ч</div>
          <div className="text-xs text-ink-400 mt-0.5">
            Агентства: {ts.agencyTotals.totalHours} ч · Самостоятельные: {ts.directTotals.totalHours} ч
          </div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">HR-агентства (УПД)</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">
            {formatRub(Math.round(ts.agencyTotals.totalWithVat))} ₽
          </div>
          <div className="text-xs text-ink-400 mt-0.5">
            {ts.agencySummaries.length} агентств · НДС {formatRub(Math.round(ts.agencyTotals.vatAmount))} ₽
          </div>
        </div>
        <div className="card !p-4 border-[#C7D2FE] bg-[#EEF2FF]/40">
          <div className="text-xs uppercase text-[#3730A3]">Самостоятельные исполнители</div>
          <div className="text-2xl font-bold text-[#111111] mt-1">
            {formatRub(Math.round(ts.directTotals.hotelTotal))} ₽
          </div>
          <div className="text-xs text-[#4338CA] mt-0.5">
            {ts.directTotals.workersCount} чел. · {ts.directTotals.totalHours} ч · без доплат сверху
          </div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Итого к оплате Horeca.tech</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{formatRub(grandTotal)} ₽</div>
          <div className="text-xs text-ink-400 mt-0.5">{ts.totals.shiftsCount} подтверждённых смен</div>
        </div>
      </div>

      {/* Плоские underline-вкладки контуров сверки */}
      <div className="flex items-center gap-6 border-b border-black/[0.08] overflow-x-auto">
        {(
          [
            {
              key: "all" as const,
              label: "Все",
              count: ts.agencyTotals.shiftsCount + ts.directTotals.shiftsCount,
            },
            {
              key: "agencies" as const,
              label: "HR-агентства (УПД)",
              count: ts.agencyTotals.shiftsCount,
            },
            {
              key: "direct" as const,
              label: "Самостоятельные (чеки НПД)",
              count: ts.directTotals.shiftsCount,
            },
          ]
        ).map((tab) => {
          const active = scope === tab.key;
          return (
            <Link
              key={tab.key}
              href={scopeHref(tab.key)}
              className={`inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
                active
                  ? "border-[#111111] text-[#111111] font-medium"
                  : "border-transparent text-black/45 hover:text-[#111111]"
              }`}
            >
              <span>{tab.label}</span>
              <span className="text-xs tabular-nums text-black/40">{tab.count}</span>
            </Link>
          );
        })}
      </div>

      {/* КОНТУР 1: HR-АГЕНТСТВА — СВЕРКА ПО УПД */}
      {showAgencies && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#5250F7]" />
                <h2 className="section-title">HR-агентства · сверка по УПД и 1С</h2>
              </div>
              <p className="text-xs text-ink-500 mt-0.5">
                Закрываются по УПД в Контур.Диадоке и реестру 1С (с учётом ставки НДС по договору).
              </p>
            </div>
          </div>

          {ts.agencySummaries.length === 0 ? (
            <div className="card text-center py-8 text-ink-500 text-sm">
              За выбранный период нет подтверждённых часов от HR-агентств.
            </div>
          ) : (
            ts.agencySummaries.map((ag) => (
              <div key={ag.agencyId ?? ag.agencyName} className="card space-y-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <h3 className="font-bold text-lg text-ink-900">{ag.agencyName}</h3>
                    <div className="text-xs text-ink-500 mt-0.5 space-x-2">
                      {ag.agencyInn && <span>ИНН {ag.agencyInn}</span>}
                      {ag.contractNumber && <span>· Договор № {ag.contractNumber}</span>}
                      <span>· НДС {ag.vatRate}%</span>
                      <span>· Оплата {ag.paymentDays} дн.</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {ag.agencyId && (
                      <a
                        href={`/api/hr/export-upd?from=${fromStr}&to=${toStr}&agencyId=${ag.agencyId}`}
                        className="btn-accent !py-1.5 !px-3 text-xs"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        Скачать УПД XML (Диадок 5.03)
                      </a>
                    )}
                    {canExportPii && (
                      <a
                        href={`/api/hr/export-1c?from=${fromStr}&to=${toStr}${ag.agencyId ? `&agencyId=${ag.agencyId}` : ""}`}
                        className="btn-secondary !py-1.5 !px-3 text-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Excel 1С
                      </a>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                        <th className="py-2 pr-3">Подразделение (ЦФО)</th>
                        <th className="py-2 pr-3">Услуга (как в УПД)</th>
                        <th className="py-2 pr-3 text-right">Часы</th>
                        <th className="py-2 pr-3 text-right">Ставка</th>
                        <th className="py-2 pr-3 text-right">Без НДС</th>
                        <th className="py-2 text-right">С НДС ({ag.vatRate}%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100">
                      {ag.groupedLines.map((line, i) => (
                        <tr key={i}>
                          <td className="py-2 pr-3 font-medium text-ink-900">{line.departmentName}</td>
                          <td className="py-2 pr-3 text-ink-600">{line.serviceName}</td>
                          <td className="py-2 pr-3 text-right">{line.hours}</td>
                          <td className="py-2 pr-3 text-right">{formatRub(line.hourlyRate)} ₽</td>
                          <td className="py-2 pr-3 text-right">{formatRub(Math.round(line.subtotal))} ₽</td>
                          <td className="py-2 text-right font-semibold">{formatRub(Math.round(line.totalWithVat))} ₽</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-ink-200 font-semibold text-ink-900">
                        <td colSpan={2} className="py-2.5">Итого по агентству (УПД)</td>
                        <td className="py-2.5 pr-3 text-right">{ag.totalHours} ч</td>
                        <td className="py-2.5 pr-3"></td>
                        <td className="py-2.5 pr-3 text-right">{formatRub(Math.round(ag.subtotal))} ₽</td>
                        <td className="py-2.5 text-right">{formatRub(Math.round(ag.totalWithVat))} ₽</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            ))
          )}

          {/* Сверка входящего УПД (ZIP-архив или XML) от HR-агентства */}
          <UpdReconciler from={fromStr} to={toStr} />
        </section>
      )}

      {/* КОНТУР 2: САМОСТОЯТЕЛЬНЫЕ ИСПОЛНИТЕЛИ — ПРЯМАЯ ОПЛАТА И ЧЕКИ НПД */}
      {showDirect && (
        <section className="space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#5250F7]" />
                <h2 className="section-title">Самостоятельные исполнители · расчёты через Horeca.tech</h2>
              </div>
              <p className="text-xs text-ink-500 mt-0.5">
                Отель оплачивает единый счёт Horeca.tech ровно по ставкам смен (0% при пополнении, без НДС). Платформа автоматически выплачивает исполнителю (с удержанием комиссии 5% при выплате) и получает чек ФНС НПД на полную сумму смены через Jump.Finance.
              </p>
            </div>
            <Link
              href={`/hr/finance?from=${fromStr}&to=${toStr}`}
              className="btn-primary !py-2 !px-4 text-xs shrink-0"
            >
              Перейти к оплате с р/с →
            </Link>
          </div>

          {ts.directWorkers.length === 0 ? (
            <div className="card text-center py-8 text-ink-500 text-sm">
              За выбранный период нет подтверждённых часов по самостоятельным исполнителям.
            </div>
          ) : (
            <div className="space-y-3">
              {ts.directWorkers.map((w) => (
                <div key={w.workerId} className="card space-y-3">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-base text-ink-900">{w.workerName}</h3>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[11px] font-medium">
                          <UserCheck className="w-3 h-3" />
                          Самостоятельный · чек НПД
                        </span>
                        {w.workerNpdStatus === "ACTIVE" && (
                          <span className="badge-success">НПД активен</span>
                        )}
                      </div>
                      <div className="text-xs text-ink-500 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                        {canExportPii && w.workerPhone && <span>{w.workerPhone}</span>}
                        {w.workerInn ? (
                          <span>ИНН {w.workerInn}</span>
                        ) : (
                          <span className="text-amber-700">ИНН не указан в профиле</span>
                        )}
                        <span>· {w.totalHours} ч · без НДС</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-lg font-bold text-ink-900 tabular-nums">
                        {formatRub(Math.round(w.hotelTotal))} ₽
                      </div>
                      <div className="text-xs text-ink-500">
                        {w.unpaidCount === 0
                          ? "Выплата подтверждена Jump.Finance"
                          : `К оплате Horeca.tech: ${w.unpaidCount} смен`}
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                          <th className="py-2 pr-3">Дата</th>
                          <th className="py-2 pr-3">Подразделение / должность</th>
                          <th className="py-2 pr-3 text-right">Часы</th>
                          <th className="py-2 pr-3 text-right">Ставка</th>
                          <th className="py-2 pr-3 text-right">К выплате</th>
                          <th className="py-2 text-right">Статус чека</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink-100">
                        {w.shifts.map((sh) => {
                          const isPaid = sh.payoutStatus === "PAID";
                          const isProcessing = sh.payoutStatus === "PROCESSING";
                          return (
                            <tr key={sh.applicationId}>
                              <td className="py-2 pr-3 whitespace-nowrap text-ink-700">
                                {sh.date.toLocaleDateString("ru-RU", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  year: "numeric",
                                })}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-ink-900">{sh.positionName}</span>
                                <span className="text-ink-400"> · {sh.departmentName}</span>
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">{sh.actualHours} ч</td>
                              <td className="py-2 pr-3 text-right tabular-nums">{formatRub(sh.hourlyRate)} ₽</td>
                              <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                                {formatRub(Math.round(sh.hotelTotal))} ₽
                              </td>
                              <td className="py-2 text-right">
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Выплачено · чек НПД
                                  </span>
                                ) : isProcessing ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    В обработке Jump
                                  </span>
                                ) : (
                                  <span
                                    title="Статус обновляется автоматически после подтверждения выплаты и чека НПД через Jump.Finance / Банк API"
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
              ))}
            </div>
          )}
        </section>
      )}

      {/* Импорт и аудит выгрузки из Bruno (.xlsx) */}
      <BrunoImporter />
    </div>
  );
}
