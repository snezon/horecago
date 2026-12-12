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
  Clock,
  RefreshCw,
  Landmark,
  ShieldCheck,
  QrCode,
  Trash2,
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
import {
  calculateDepositInvoiceBreakdown,
  netAfterCommission,
  PLATFORM_COMMISSION_PCT,
} from "@/lib/domain/finance";
import {
  formatRub,
  mskMonthBounds,
  mskYmd,
  parseMskDateEnd,
  parseMskDateStart,
} from "@/lib/datetime";
import { DepositTopUpCard } from "./DepositTopUpCard";
import { deleteDepositInvoiceAction } from "./actions";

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

  // Резерв кошелька считаем по чистой сумме выплат самозанятым (90% ставки),
  // т.к. агентская комиссия 10% удерживается сразу при пополнении кошелька.
  const directReservedRub = Math.round(
    unpaidDirectApps.reduce((sum, app) => {
      const rate = effectiveHourlyRate(app, app.shift);
      const isClosed = Boolean(app.supervisorConfirmedAt || app.outcome === "SHOWED");
      const hours = isClosed ? billableHoursOf(app, app.shift) : plannedHoursOf(app.shift);
      return sum + netAfterCommission(hours * rate, PLATFORM_COMMISSION_PCT);
    }, 0),
  );
  const depositBalanceRub = ctx.org.directBalanceRub;
  const depositFreeRub = Math.max(0, depositBalanceRub - directReservedRub);
  const depositDeficitRub = Math.max(0, directReservedRub - depositBalanceRub);
  // Рекомендуемая сумма счёта (с учётом удержания 10% комиссии при пополнении, чтобы на кошелёк зачислилось ровно depositDeficitRub)
  const recommendedTopUpRub =
    depositDeficitRub > 0
      ? Math.ceil((depositDeficitRub * 100) / (100 - PLATFORM_COMMISSION_PCT))
      : 0;
  const isZeroBudget = depositBalanceRub <= 0;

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
          <h1 className="text-3xl font-bold text-ink-900">Финансы отеля</h1>
          <p className="text-sm text-ink-500 mt-1">
            Кошелёк для автоматических выплат самозанятым (Jump.Finance) и постоплата по УПД для HR-агентств.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={`/api/hr/invoice?from=${fromStr}&to=${toStr}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary !py-2 !px-3.5 text-xs"
          >
            <FileText className="w-3.5 h-3.5" />
            Сводный счёт (QR / PDF)
          </a>
          <Link href={`/hr/timesheet?from=${fromStr}&to=${toStr}`} className="btn-secondary !py-2 !px-3.5 text-xs">
            Открыть сверку
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {createdInvoice && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Счёт <b>{createdInvoice.invoiceNumber}</b> на{" "}
              <b>{formatRub(createdInvoice.amountRub)} ₽</b> создан (к зачислению на кошелёк:{" "}
              <b>{formatRub(calculateDepositInvoiceBreakdown(createdInvoice.amountRub).workerPayoutAmount)} ₽</b>
              ). После оплаты с р/с или по QR-коду баланс пополняется автоматически в течение 1–5 минут после проведения платежа банком.
            </span>
          </div>
          <a
            href={`/api/hr/deposit-invoice/${createdInvoice.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-1.5 text-xs font-medium hover:bg-[#2A2A2A]"
          >
            <QrCode className="w-3.5 h-3.5" />
            Открыть счёт с QR (PDF)
          </a>
        </div>
      )}

      {searchParams?.depositError === "amount" && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          Укажите сумму пополнения больше 0 ₽.
        </div>
      )}

      {/* 1. КОШЕЛЁК ОТЕЛЯ И СОЗДАНИЕ СЧЁТА НА ПОПОЛНЕНИЕ — ПЕРВЫМ БЛОКОМ */}
      <section className="card space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-black/[0.06]">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs uppercase tracking-wide text-black/50 font-medium flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#5250F7]" />
                Кошелёк отеля · Самозанятые
              </span>
              {isZeroBudget ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium">
                  Пополните кошелёк для расчёта с самозанятыми исполнителями
                </span>
              ) : depositDeficitRub > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/70 text-xs font-medium">
                  Не хватает {formatRub(depositDeficitRub)} ₽ под активные смены
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Бюджет покрывает все смены
                </span>
              )}
            </div>

            <div className="flex items-baseline gap-4 flex-wrap">
              <div className="text-3xl sm:text-4xl font-bold tabular-nums tracking-tight text-[#111111]">
                {formatRub(depositBalanceRub)} ₽
              </div>
              <div className="text-xs text-black/55 tabular-nums flex flex-wrap gap-x-3 gap-y-1">
                <span>
                  В резерве под смены: <b className="text-[#111111]">{formatRub(directReservedRub)} ₽</b> ({unpaidDirectApps.length})
                </span>
                {!isZeroBudget && (
                  <span>
                    Свободно: <b className="text-[#111111]">{formatRub(depositFreeRub)} ₽</b>
                  </span>
                )}
              </div>
            </div>

            {isZeroBudget && (
              <p className="text-xs text-black/55">
                Создайте счёт и оплатите с р/с или по QR-коду Т-Банка — мы проверяем выписку каждую минуту, баланс пополняется автоматически в течение 1–5 минут после проведения платежа банком.
              </p>
            )}
          </div>
        </div>

        {/* Форма создания счёта */}
        <div className="space-y-2.5">
          <div className="text-sm font-medium text-[#111111] flex items-center gap-1.5">
            <QrCode className="w-4 h-4 text-[#5250F7]" />
            Создать счёт на пополнение кошелька
          </div>
          <DepositTopUpCard
            recommendedAmount={recommendedTopUpRub}
            fromStr={fromStr}
            toStr={toStr}
          />
        </div>

        {depositInvoices.length > 0 && (
          <div className="pt-2 border-t border-black/[0.06] space-y-2">
            <div className="text-xs uppercase tracking-wide text-ink-500">
              Созданные счета на пополнение
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                    <th className="py-2 pr-3">Счёт</th>
                    <th className="py-2 pr-3">Дата</th>
                    <th className="py-2 pr-3 text-right">Сумма счёта</th>
                    <th className="py-2 pr-3 text-right">На кошелёк (90%)</th>
                    <th className="py-2 pr-3 text-right">Комиссия (10%)</th>
                    <th className="py-2 pr-3">Статус (Т-Банк API)</th>
                    <th className="py-2 text-right">Документы</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {depositInvoices.map((inv) => {
                    const invBreak = calculateDepositInvoiceBreakdown(inv.amountRub);
                    const fmtExact = (n: number) =>
                      n.toLocaleString("ru-RU", {
                        minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
                        maximumFractionDigits: 2,
                      });
                    return (
                    <tr key={inv.id}>
                      <td className="py-2.5 pr-3 font-medium text-ink-900 tabular-nums whitespace-nowrap">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-2.5 pr-3 text-ink-600 whitespace-nowrap">
                        {inv.createdAt.toLocaleDateString("ru-RU", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          timeZone: "Europe/Moscow",
                        })}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">
                        {formatRub(inv.amountRub)} ₽
                      </td>
                      <td className="py-2.5 pr-3 text-right text-ink-700 tabular-nums whitespace-nowrap">
                        {fmtExact(invBreak.workerPayoutAmount)} ₽
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap">
                        <div className="text-ink-900 font-medium">{fmtExact(invBreak.commissionAmount)} ₽</div>
                        <div className="text-[11px] text-black/45">
                          НДС {invBreak.commissionVatPct}%: {fmtExact(invBreak.commissionVatAmount)} ₽
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {inv.status === "CREDITED" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium whitespace-nowrap">
                            <CheckCircle2 className="w-3 h-3" />
                            Зачислено по выписке банка
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium whitespace-nowrap">
                            <Clock className="w-3 h-3" />
                            Ожидает оплаты · проверяем каждую минуту
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2.5 flex-wrap">
                          <a
                            href={`/api/hr/deposit-invoice/${inv.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-black/70 hover:text-[#111111] hover:underline whitespace-nowrap"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Счёт (QR)
                          </a>
                          {inv.status === "CREDITED" ? (
                            <>
                              <a
                                href={`/api/hr/deposit-invoice/${inv.id}/upd`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] px-2.5 py-1 text-xs font-medium text-[#4338CA] hover:bg-[#E0E7FF] transition-colors whitespace-nowrap"
                              >
                                <FileText className="w-3 h-3" />
                                УПД (PDF)
                              </a>
                              <a
                                href={`/api/hr/deposit-invoice/${inv.id}/upd?format=xml`}
                                className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-black/10 transition-colors whitespace-nowrap"
                                title="Скачать УПД в формате ФНС 5.03 для Диадок / ЭДО / 1С"
                              >
                                <FileCode2 className="w-3 h-3" />
                                XML
                              </a>
                            </>
                          ) : (
                            <form action={deleteDepositInvoiceAction} className="inline-flex">
                              <input type="hidden" name="invoiceId" value={inv.id} />
                              <input type="hidden" name="from" value={fromStr} />
                              <input type="hidden" name="to" value={toStr} />
                              <button
                                type="submit"
                                title="Удалить неоплаченный счёт"
                                aria-label="Удалить счёт"
                                className="inline-flex items-center justify-center p-1 rounded-lg text-black/40 hover:text-[#111111] hover:bg-black/[0.06] transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* 2. КОМПАКТНЫЙ ФИЛЬТР ПЕРИОДА + СВОДКА ЗА ПЕРИОД */}
      <div className="space-y-4">
        <form method="get" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-black/50 font-medium">Период:</span>
            <input
              type="date"
              name="from"
              defaultValue={fromStr}
              className="!w-36 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs text-[#111111]"
            />
            <span className="text-black/35">—</span>
            <input
              type="date"
              name="to"
              defaultValue={toStr}
              className="!w-36 rounded-lg border border-black/15 bg-white px-2.5 py-1 text-xs text-[#111111]"
            />
            <button className="rounded-lg bg-black/[0.06] hover:bg-black/[0.1] px-2.5 py-1 text-xs font-medium text-[#111111] transition-colors shrink-0">
              Ок
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <a
              href={`/hr/finance?from=${firstHalfFrom}&to=${firstHalfTo}`}
              className="rounded-full bg-black/[0.05] hover:bg-black/[0.1] px-2.5 py-1 text-xs text-black/70 transition-colors"
            >
              1–15
            </a>
            <a
              href={`/hr/finance?from=${secondHalfFrom}&to=${secondHalfTo}`}
              className="rounded-full bg-black/[0.05] hover:bg-black/[0.1] px-2.5 py-1 text-xs text-black/70 transition-colors"
            >
              16–конец мес.
            </a>
          </div>
        </form>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="card !p-4 border-[#C7D2FE] bg-[#EEF2FF]/45">
            <div className="text-xs uppercase text-[#3730A3]">К оплате</div>
            <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
              {formatRub(unifiedHotelTotal)} ₽
            </div>
            <div className="text-xs text-[#4338CA] mt-0.5">
              за выбранный период
            </div>
          </div>

          <div className="card !p-4">
            <div className="text-xs uppercase text-ink-500">Ожидает оплаты</div>
            <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
              {formatRub(unifiedUnpaidTotal)} ₽
            </div>
            <div className="text-xs text-ink-500 mt-0.5">
              Оплачено: {formatRub(unifiedPaidTotal)} ₽
            </div>
          </div>

          <div className="card !p-4">
            <div className="text-xs uppercase text-ink-500">Самозанятые</div>
            <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
              {formatRub(Math.round(ts.directTotals.hotelTotal))} ₽
            </div>
            <div className="text-xs text-ink-500 mt-0.5">
              {ts.directTotals.workersCount} чел. · {ts.directTotals.totalHours} ч
            </div>
          </div>

          <div className="card !p-4">
            <div className="text-xs uppercase text-ink-500">HR-агентства</div>
            <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
              {formatRub(Math.round(ts.agencyTotals.totalWithVat))} ₽
            </div>
            <div className="text-xs text-ink-500 mt-0.5">
              {ts.agencySummaries.length} агентств · {ts.agencyTotals.totalHours} ч
            </div>
          </div>
        </div>
      </div>

      {/* 3. САМОЗАНЯТЫЕ */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="w-4 h-4 text-[#5250F7]" />
          <h2 className="section-title">Самозанятые · начисления за период</h2>
        </div>

        {ts.directWorkers.length === 0 ? (
          <div className="card text-center py-8 text-sm text-ink-500">
            За выбранный период нет закрытых смен самозанятых.
          </div>
        ) : (
          <div className="space-y-4">
            {ts.directWorkers.map((w) => {
              const unpaidShifts = w.shifts.filter((s) => s.payoutStatus !== "PAID");
              const unpaidWorkerSum = unpaidShifts.reduce((s, sh) => s + sh.amount, 0);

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
                            Нет реквизитов Jump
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
                      <div className="text-xs text-ink-500">Выплата с кошелька</div>
                      <div className="text-lg font-bold text-ink-900 tabular-nums">
                        {formatRub(Math.round(w.totalAmount))} ₽
                      </div>
                      <div className="text-[11px] text-black/45 tabular-nums">
                        ставка смены: {formatRub(Math.round(w.hotelTotal))} ₽
                      </div>
                      {unpaidShifts.length > 0 ? (
                        <div className="text-xs text-[#4338CA] mt-0.5 tabular-nums">
                          Ожидает выплаты: {formatRub(Math.round(unpaidWorkerSum))} ₽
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
                          <th className="py-2 pr-3 text-right">Ставка</th>
                          <th className="py-2 pr-3 text-right">Выплата (чек НПД)</th>
                          <th className="py-2 text-right">Статус</th>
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
                              <td className="py-2.5 pr-3 text-right tabular-nums">
                                <div className="font-semibold text-ink-900">
                                  {formatRub(Math.round(sh.amount))} ₽
                                </div>
                                <div className="text-[11px] text-black/45">
                                  ставка {formatRub(Math.round(sh.hotelTotal))} ₽
                                </div>
                              </td>
                              <td className="py-2.5 text-right">
                                <div className="inline-flex flex-col items-end gap-1">
                                  {isPaid ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Выплачено · Jump
                                    </span>
                                  ) : isProcessing ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                                      <RefreshCw className="w-3.5 h-3.5" />
                                      В обработке Jump.Finance
                                    </span>
                                  ) : (
                                    <span
                                      title="Статус обновится автоматически после пополнения кошелька и проведения выплаты в Jump.Finance"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium"
                                    >
                                      <Clock className="w-3.5 h-3.5" />
                                      Ожидает выплаты · Jump
                                    </span>
                                  )}
                                  {sh.jumpReceiptUrl && (
                                    <a
                                      href={sh.jumpReceiptUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[11px] font-medium text-[#4F46E5] hover:underline"
                                    >
                                      Чек / Акт →
                                    </a>
                                  )}
                                  {sh.payoutError && !isPaid && (
                                    <span className="text-[11px] text-black/50 max-w-[240px] text-right leading-tight">
                                      {sh.payoutError}
                                    </span>
                                  )}
                                </div>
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

      {/* 4. HR-АГЕНТСТВА · ПОСТОПЛАТА И ФАКТОРИНГ */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#5250F7]" />
            <h2 className="section-title">HR-агентства · постоплата и факторинг</h2>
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
                Постоплата по УПД в ЭДО ({ctx.org.agencyPaymentDays} дн.)
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${factoringBadge.cls}`}
              >
                <ShieldCheck className="w-3 h-3" />
                {factoringBadge.label}
              </span>
            </div>
            <p className="text-xs font-light text-black/65 max-w-2xl leading-relaxed">
              По сменам HR-агентств предоплата не требуется: по итогам периода подписывается УПД в Контур.Диадоке, агентство может получить финансирование по факторингу Т-Банк / ROWI, а отель оплачивает УПД в рамках отсрочки ({ctx.org.agencyPaymentDays} дн.).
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
                  <th className="py-2 pr-3 text-right">К оплате (с НДС)</th>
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
