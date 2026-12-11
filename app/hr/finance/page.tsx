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
  Landmark,
  ShieldCheck,
} from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import {
  buildHotelTimesheet,
  effectiveHourlyRate,
  plannedHoursOf,
  billableHoursOf,
} from "@/lib/domain/vms";
import { PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
import {
  formatRub,
  mskMonthBounds,
  mskYmd,
  parseMskDateEnd,
  parseMskDateStart,
} from "@/lib/datetime";
import { DepositTopUpCard } from "./DepositTopUpCard";

export const dynamic = "force-dynamic";

export default async function HotelFinancePage({
  searchParams,
}: {
  searchParams?: {
    from?: string;
    to?: string;
    depositCreated?: string;
    depositError?: string;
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

  const from = parseMskDateStart(searchParams?.from) ?? monthBounds.start;
  const to = parseMskDateEnd(searchParams?.to) ?? monthBounds.end;
  const fromStr = mskYmd(from);
  const toStr = mskYmd(to);

  const [ts, depositInvoices, unpaidDirectApps] = await Promise.all([
    buildHotelTimesheet({ orgId: ctx.org.id, from, to }),
    prisma.hotelDepositInvoice.findMany({
      where: { orgId: ctx.org.id },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    prisma.application.findMany({
      where: {
        agencyId: null,
        status: "HIRED",
        payoutStatus: { not: "PAID" },
        outcome: { not: "NO_SHOW" },
        shift: {
          orgId: ctx.org.id,
          status: { not: "CANCELLED" },
        },
      },
      include: { shift: true },
    }),
  ]);

  const directReservedRub = Math.round(
    unpaidDirectApps.reduce((sum, app) => {
      const rate = effectiveHourlyRate(app, app.shift);
      const isClosed = Boolean(app.supervisorConfirmedAt || app.outcome === "SHOWED");
      const hours = isClosed ? billableHoursOf(app, app.shift) : plannedHoursOf(app.shift);
      return sum + hours * rate;
    }, 0),
  );
  const depositBalanceRub = ctx.org.directBalanceRub;
  const depositFreeRub = Math.max(0, depositBalanceRub - directReservedRub);
  const depositDeficitRub = Math.max(0, directReservedRub - depositBalanceRub);
  const recommendedTopUpRub =
    depositDeficitRub > 0 ? Math.max(5_000, Math.ceil(depositDeficitRub / 1_000) * 1_000) : 0;

  const createdInvoice = searchParams?.depositCreated
    ? depositInvoices.find((inv) => inv.id === searchParams.depositCreated)
    : undefined;

  const unifiedHotelTotal = Math.round(ts.directTotals.hotelTotal + ts.agencyTotals.totalWithVat);
  const unifiedUnpaidTotal = Math.round(
    ts.directTotals.unpaidHotelTotal +
      ts.details
        .filter((d) => d.agencyId !== null && d.actualHours > 0 && d.payoutStatus !== "PAID")
        .reduce((s, d) => s + d.totalWithVat, 0),
  );
  const unifiedPaidTotal = Math.max(0, unifiedHotelTotal - unifiedUnpaidTotal);

  const factoringStatus = ctx.org.agencyFactoringStatus;
  const factoringBadge =
    factoringStatus === "ACTIVE"
      ? {
          label: `Факторинг активен · лимит ${formatRub(ctx.org.agencyFactoringLimitRub)} ₽`,
          cls: "bg-[#ECFCCB] text-[#3F6212]",
        }
      : factoringStatus === "PENDING_LIMIT"
        ? {
            label: "На согласовании лимита в Т-Банке / ROWI",
            cls: "bg-[#FEF3C7] text-[#92400E]",
          }
        : {
            label: "Факторинг Т-Банк / ROWI не подключён",
            cls: "bg-[#F4F4F5] text-black/65",
          };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
            Единый платёжный агент Horeca.tech
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Финансы отеля</h1>
          <p className="text-sm text-ink-500 mt-1 max-w-2xl">
            Внешним исполнителям (НПД) выплаты уходят автоматически с вашего депозитного баланса через Jump.Finance; смены через HR-агентства закрываются по УПД в ЭДО с отсрочкой {ctx.org.agencyPaymentDays} дн. (факторинг Т-Банк / ROWI).
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={`/api/hr/invoice?from=${fromStr}&to=${toStr}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary !py-2.5 !px-4 text-sm"
          >
            <FileText className="w-4 h-4" />
            Сводный счёт за период
          </a>
          <Link href={`/hr/timesheet?from=${fromStr}&to=${toStr}`} className="btn-secondary !py-2.5 !px-4 text-sm">
            Открыть сверку
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {createdInvoice && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Счёт на пополнение депозита <b>{createdInvoice.invoiceNumber}</b> на{" "}
              <b>{formatRub(createdInvoice.amountRub)} ₽</b> сформирован. После оплаты с р/с баланс пополнится автоматически по API банка.
            </span>
          </div>
          <a
            href={`/api/hr/deposit-invoice/${createdInvoice.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
          >
            <FileText className="w-3.5 h-3.5" />
            Открыть счёт (PDF / печать)
          </a>
        </div>
      )}

      {searchParams?.depositError === "amount" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          Укажите сумму пополнения депозита от 5 000 ₽.
        </div>
      )}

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

      {/* 4 KPI-карточки единого расчёта с Horeca.tech */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card !p-4 border-[#C7D2FE] bg-[#EEF2FF]/45">
          <div className="text-xs uppercase text-[#3730A3]">Итого к оплате Horeca.tech</div>
          <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
            {formatRub(unifiedHotelTotal)} ₽
          </div>
          <div className="text-xs text-[#4338CA] mt-0.5">
            ровно по ставкам смен · комиссия {PLATFORM_COMMISSION_PCT}% внутри
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Ожидает оплаты по счёту</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(unifiedUnpaidTotal)} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            Оплачено: {formatRub(unifiedPaidTotal)} ₽
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Самостоятельные исполнители</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(Math.round(ts.directTotals.hotelTotal))} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            {ts.directTotals.workersCount} чел. · {ts.directTotals.totalHours} ч
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500">Через HR-агентства</div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {formatRub(Math.round(ts.agencyTotals.totalWithVat))} ₽
          </div>
          <div className="text-xs text-ink-500 mt-0.5">
            {ts.agencySummaries.length} агентств · {ts.agencyTotals.totalHours} ч
          </div>
        </div>
      </div>

      {/* КОНТУР 1: ДЕПОЗИТНЫЙ БАЛАНС НА ВНЕШНИХ ИСПОЛНИТЕЛЕЙ (НПД · JUMP.FINANCE) */}
      <section className="card space-y-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <div className="text-xs uppercase tracking-wide text-[#4338CA] font-medium flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5" />
              Контур 1 · Предоплата (депозит) для внешних исполнителей НПД
            </div>
            <h2 className="text-xl font-bold text-ink-900">Баланс отеля на выплаты самозанятым</h2>
            <p className="text-xs text-ink-500 max-w-2xl">
              Пополняйте депозит с расчётного счёта заранее — после закрытия смены супервайзером деньги уходят исполнителю через Jump.Finance автоматически в тот же день. Зачисление на баланс происходит строго по API банка.
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-[#EEF2FF]/60 border border-[#C7D2FE] p-4">
            <div className="text-xs text-[#3730A3]">Баланс депозита (подтверждён банком)</div>
            <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
              {formatRub(depositBalanceRub)} ₽
            </div>
            <div className="text-[11px] text-[#4338CA] mt-0.5">
              Свободный остаток: {formatRub(depositFreeRub)} ₽
            </div>
          </div>

          <div className="rounded-2xl bg-[#F4F4F5] p-4">
            <div className="text-xs text-black/55">Зарезервировано под смены НПД</div>
            <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
              {formatRub(directReservedRub)} ₽
            </div>
            <div className="text-[11px] text-black/50 mt-0.5">
              {unpaidDirectApps.length} активных и неоплаченных смен
            </div>
          </div>

          <div
            className={`rounded-2xl p-4 ${
              depositDeficitRub > 0
                ? "bg-[#FEF3C7]/70 border border-[#FDE68A]"
                : "bg-[#ECFCCB]/60 border border-[#BEF264]"
            }`}
          >
            <div className="text-xs text-black/65">
              {depositDeficitRub > 0 ? "Рекомендуем пополнить депозит" : "Покрытие активных смен"}
            </div>
            <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
              {depositDeficitRub > 0 ? `${formatRub(depositDeficitRub)} ₽` : "100% покрыто"}
            </div>
            <div className="text-[11px] text-black/55 mt-0.5">
              {depositDeficitRub > 0
                ? "Чтобы выплаты после закрытия смен уходили без задержек"
                : "Выплаты уйдут автоматически после чекина"}
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-[#FAFAFB] border border-black/[0.06] p-4 space-y-3">
          <div className="text-xs font-medium text-[#111111] flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-[#5250F7]" />
            Выставить счёт на пополнение баланса с р/с юрлица
          </div>
          <DepositTopUpCard
            recommendedAmount={recommendedTopUpRub}
            fromStr={fromStr}
            toStr={toStr}
          />
        </div>

        {depositInvoices.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs uppercase tracking-wide text-ink-500">
              Выставленные счета на пополнение депозита
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                    <th className="py-2 pr-3">Счёт</th>
                    <th className="py-2 pr-3">Дата</th>
                    <th className="py-2 pr-3 text-right">Сумма</th>
                    <th className="py-2 pr-3">Статус (Банк API)</th>
                    <th className="py-2 text-right">Документ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {depositInvoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 pr-3 font-medium text-ink-900 tabular-nums">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-2 pr-3 text-ink-600 whitespace-nowrap">
                        {inv.createdAt.toLocaleDateString("ru-RU", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          timeZone: "Europe/Moscow",
                        })}
                      </td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                        {formatRub(inv.amountRub)} ₽
                      </td>
                      <td className="py-2 pr-3">
                        {inv.status === "CREDITED" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            Зачислено по выписке банка
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium">
                            <Clock className="w-3 h-3" />
                            Ожидает зачисления с р/с
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right">
                        <a
                          href={`/api/hr/deposit-invoice/${inv.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          PDF / печать
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Расшифровка по самостоятельным исполнителям за период */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-[#5250F7]" />
          <h2 className="section-title">Внешние исполнители (НПД) · списания с депозита за период</h2>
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
                        {w.totalHours} ч · без доплат сверху (комиссия агента {PLATFORM_COMMISSION_PCT}% включена)
                      </div>
                      <div className="text-lg font-bold text-ink-900 tabular-nums">
                        К оплате Horeca.tech: {formatRub(Math.round(w.hotelTotal))} ₽
                      </div>
                      {unpaidShifts.length > 0 ? (
                        <div className="text-xs text-[#4338CA] mt-0.5 tabular-nums">
                          В счёте к оплате: {formatRub(Math.round(unpaidHotelSum))} ₽
                        </div>
                      ) : (
                        <div className="text-xs text-[#3F6212] mt-0.5">
                          Выплата подтверждена Jump.Finance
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
                          <th className="py-2 pr-3 text-right">Ставка отеля</th>
                          <th className="py-2 pr-3 text-right">К оплате Horeca.tech</th>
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
                                {formatRub(sh.hourlyRate)} ₽/ч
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

      {/* КОНТУР 2: HR-АГЕНТСТВА · ПОСТОПЛАТА И ФАКТОРИНГ Т-БАНК / ROWI */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#5250F7]" />
            <h2 className="section-title">Контур 2 · HR-агентства (постоплата и факторинг Т-Банк / ROWI)</h2>
          </div>
          <Link
            href={`/hr/timesheet?from=${fromStr}&to=${toStr}&scope=agencies`}
            className="text-xs font-medium text-[#4F46E5] hover:underline"
          >
            Сверить УПД (ZIP / XML) →
          </Link>
        </div>

        <div className="rounded-[20px] bg-[#F4F4F5] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium text-[#111111] flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-[#5250F7]" />
                Постоплата по УПД в ЭДО ({ctx.org.agencyPaymentDays} дн.) · Факторинг Т-Банк / ROWI
              </span>
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${factoringBadge.cls}`}>
                <ShieldCheck className="w-3 h-3" />
                {factoringBadge.label}
              </span>
            </div>
            <p className="text-xs font-light text-black/65 max-w-2xl leading-relaxed">
              По сменам HR-агентств отель не вносит предоплату: по итогам недели/периода подписывается УПД в Контур.Диадоке, факторинг Т-Банк / ROWI сразу финансирует выплату агентству, а отель оплачивает УПД в рамках согласованной отсрочки ({ctx.org.agencyPaymentDays} дн.).
            </p>
          </div>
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
