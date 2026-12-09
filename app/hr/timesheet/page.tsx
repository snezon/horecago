import { redirect } from "next/navigation";
import { Download, FileCode2, FileSpreadsheet, Send, CheckCircle2 } from "lucide-react";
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

export default async function TimesheetPage({
  searchParams,
}: {
  searchParams: { from?: string; to?: string; reportSent?: string; verifyRequired?: string };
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

  const [ts, canExportPii] = await Promise.all([
    buildHotelTimesheet({ orgId: ctx.org.id, from, to }),
    canAccessSensitiveWorkerPii(user.id, ctx.org.id),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Сверка и бухгалтерия</div>
          <h1 className="text-3xl font-bold text-ink-900">Сверка часов, табель 1С и УПД</h1>
          <p className="text-sm text-ink-500 mt-1">
            Автосверка фактических часов по подразделениям (ЦФО) за любой период, выгрузка для 1С и загрузка УПД Диадок.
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

      {!canExportPii && (
        <ContactsLocked />
      )}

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
        <div className="flex items-center gap-2 text-sm">
          <span className="text-ink-500">Период:</span>
          <input type="date" name="from" defaultValue={fromStr} className="input !py-1.5 text-sm w-40" />
          <span className="text-ink-400">—</span>
          <input type="date" name="to" defaultValue={toStr} className="input !py-1.5 text-sm w-40" />
          <button className="btn-secondary !py-1.5 !px-3 text-sm">Показать</button>
        </div>
        <div className="flex items-center gap-1.5 ml-auto">
          <a href={`/hr/timesheet?from=${firstHalfFrom}&to=${firstHalfTo}`} className="chip-default text-xs">
            1–15 числа
          </a>
          <a href={`/hr/timesheet?from=${secondHalfFrom}&to=${secondHalfTo}`} className="chip-default text-xs">
            16–конец мес.
          </a>
        </div>
      </form>

      {/* Итоговые карточки */}
      <div className="grid sm:grid-cols-4 gap-4">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Подтверждено часов</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{ts.totals.totalHours} ч</div>
          <div className="text-xs text-ink-400">{ts.totals.shiftsCount} смен</div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Сумма без НДС</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{formatRub(Math.round(ts.totals.subtotal))} ₽</div>
        </div>
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Итого с НДС</div>
          <div className="text-2xl font-bold text-ink-900 mt-1">{formatRub(Math.round(ts.totals.totalWithVat))} ₽</div>
          <div className="text-xs text-ink-400">НДС: {formatRub(Math.round(ts.totals.vatAmount))} ₽</div>
        </div>
        <div className="card !p-4 border-accent-200 bg-accent-50/40">
          <div className="text-xs uppercase text-accent-800">Комиссия платформы (3%)</div>
          <div className="text-2xl font-bold text-accent-900 mt-1">{formatRub(Math.round(ts.totals.commissionAmount))} ₽</div>
          <div className="text-xs text-accent-700">удерживается с HR-агентств</div>
        </div>
      </div>

      {/* Сводка по агентствам и генерация УПД XML */}
      <section className="space-y-4">
        <h2 className="section-title">Сводка по агентствам и подразделениям (ЦФО)</h2>
        {ts.byAgency.length === 0 ? (
          <div className="card text-center py-10 text-ink-500 text-sm">
            За выбранный период нет подтверждённых часов. Отметьте выходы в разделе «Чекин».
          </div>
        ) : (
          ts.byAgency.map((ag) => (
            <div key={ag.agencyId ?? ag.agencyName} className="card space-y-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <h3 className="font-bold text-lg text-ink-900">{ag.agencyName}</h3>
                  <div className="text-xs text-ink-500 mt-0.5 space-x-2">
                    {ag.agencyInn && <span>ИНН {ag.agencyInn}</span>}
                    {ag.contractNumber && <span>· Договор № {ag.contractNumber}</span>}
                    <span>· НДС {ag.vatRate}%</span>
                    <span>· Оплата {ag.paymentDays} дн.</span>
                    <span className="text-accent-700 font-medium">
                      · Комиссия сервиса {ag.commissionPct}% ({formatRub(Math.round(ag.commissionAmount))} ₽)
                    </span>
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
                      <td colSpan={2} className="py-2.5">Итого по агентству</td>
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
      </section>

      {/* Сверка входящего УПД из Диадока */}
      <UpdReconciler from={fromStr} to={toStr} />

      {/* Импорт и аудит выгрузки из Bruno (.xlsx) */}
      <BrunoImporter />
    </div>
  );
}
