import Link from "next/link";
import { redirect } from "next/navigation";
import { Lock, Wallet, CheckCircle2, Building2, Calendar, Clock, AlertCircle, ArrowRight } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatRub, shiftLabel } from "@/lib/datetime";
import {
  calculateWorkerShiftBreakdown,
  checkWorkerPayoutRequisites,
  classifyWorkerEarning,
  PLATFORM_COMMISSION_PCT,
  roundRub,
  type WorkerTaxStatus,
} from "@/lib/domain/finance";

export const dynamic = "force-dynamic";

type FilterKey = "all" | "frozen" | "available" | "paid";

export default async function WorkerFinancePage({
  searchParams,
}: {
  searchParams?: { status?: string; error?: string; tab?: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?role=WORKER");
  if (user.role !== "WORKER") redirect("/");

  const apps = await prisma.application.findMany({
    where: {
      workerId: user.id,
      status: "HIRED",
    },
    include: {
      agency: { select: { name: true } },
      shift: {
        include: {
          position: true,
          org: { select: { name: true } },
          hr: { include: { hrProfile: { select: { hotelName: true } } } },
        },
      },
    },
    orderBy: { shift: { shiftStart: "desc" } },
    take: 200,
  });

  const wp = user.workerProfile;
  const initialTaxStatus: WorkerTaxStatus =
    wp?.taxStatus === "IP" ? "IP" : wp?.taxStatus === "IP_NPD" ? "IP_NPD" : "NPD";

  const rows = apps
    .map((app) => {
      const calc = classifyWorkerEarning(app, app.shift);
      const breakdown = calculateWorkerShiftBreakdown(
        calc.grossAmount,
        calc.commissionPct,
        initialTaxStatus,
      );
      return {
        app,
        ...calc,
        breakdown,
        isAgencyShift: Boolean(app.agencyId),
        employerName:
          app.shift.org?.name || app.shift.hr.hrProfile?.hotelName || "Работодатель",
      };
    })
    .filter((r) => r.stage !== "CANCELLED");

  const frozenTotal = roundRub(
    rows.filter((r) => r.stage === "FROZEN").reduce((s, r) => s + r.amount, 0),
  );
  const availableTotal = roundRub(
    rows.filter((r) => r.stage === "AVAILABLE").reduce((s, r) => s + r.amount, 0),
  );
  const paidTotal = roundRub(
    rows.filter((r) => r.stage === "PAID").reduce((s, r) => s + r.amount, 0),
  );

  const totalGross = roundRub(rows.reduce((s, r) => s + r.breakdown.grossAmount, 0));
  const totalCommission = roundRub(rows.reduce((s, r) => s + r.breakdown.platformCommission, 0));
  const totalNpdTax = roundRub(rows.reduce((s, r) => s + r.breakdown.npdTaxAmount, 0));
  const totalPayoutToCard = roundRub(rows.reduce((s, r) => s + r.breakdown.payoutToCard, 0));
  const totalNetAfterTax = roundRub(rows.reduce((s, r) => s + r.breakdown.netAfterTax, 0));

  const frozenCount = rows.filter((r) => r.stage === "FROZEN").length;
  const availableCount = rows.filter((r) => r.stage === "AVAILABLE").length;
  const paidCount = rows.filter((r) => r.stage === "PAID").length;

  const activeTab: FilterKey =
    searchParams?.tab === "frozen" ||
    searchParams?.tab === "available" ||
    searchParams?.tab === "paid"
      ? searchParams.tab
      : "all";

  const visibleRows = rows.filter((r) => {
    if (activeTab === "frozen") return r.stage === "FROZEN";
    if (activeTab === "available") return r.stage === "AVAILABLE";
    if (activeTab === "paid") return r.stage === "PAID";
    return true;
  });

  const reqCheck = checkWorkerPayoutRequisites({
    fullName: user.name,
    inn: wp?.inn,
    birthDate: wp?.birthDate,
    passportSeries: wp?.passportSeries,
    passportNumber: wp?.passportNumber,
    npdStatus: wp?.npdStatus,
    taxStatus: initialTaxStatus,
    payoutMethod: wp?.payoutMethod,
    payoutPhone: wp?.payoutPhone,
    payoutBankName: wp?.payoutBankName,
    payoutBankAccount: wp?.payoutBankAccount,
    payoutBankBik: wp?.payoutBankBik,
  });

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10 pb-10 space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">Выплаты и реквизиты</div>
        <h1 className="text-3xl font-bold text-ink-900">Мои финансы</h1>
        <p className="text-sm text-ink-500 mt-1">
          Чек НПД формируется на полную сумму смены (доход). Из выплаты удерживается комиссия платформы {PLATFORM_COMMISSION_PCT}% (включая эквайринг), налог НПД 6% оплачивается самостоятельно в «Мой налог». После закрытия смены супервайзером деньги уходят автоматически через Jump.Finance.
        </p>
      </div>

      {searchParams?.status === "synced" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Реквизиты сохранены, статус НПД проверен и синхронизирован с Jump.Finance.</span>
        </div>
      )}
      {searchParams?.status === "saved" && (
        <div className="rounded-2xl bg-[#ECFCCB] px-4 py-3 text-sm text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Реквизиты для выплат сохранены.</span>
        </div>
      )}
      {searchParams?.error && (
        <div className="rounded-2xl bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
          {searchParams.error === "invalid_inn"
            ? "Проверьте ИНН — он должен содержать 12 цифр и корректную контрольную сумму."
            : searchParams.error === "invalid_sbp"
              ? "Укажите корректный номер телефона для получения выплат по СБП."
              : "Проверьте расчётный счёт (20 цифр) и БИК банка (9 цифр)."}
        </div>
      )}

      {/* 3 карточки баланса */}
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="card !p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs uppercase text-ink-500">
            <span>Заморожено</span>
            <Lock className="w-4 h-4 text-black/35" />
          </div>
          <div className="text-2xl font-bold text-ink-900 tabular-nums">
            {formatRub(Math.round(frozenTotal))} ₽
          </div>
          <p className="text-xs text-ink-500">
            {frozenCount} смен · разморозится после закрытия смены супервайзером
          </p>
        </div>

        <div className="card !p-5 border-[#C7D2FE] bg-[#EEF2FF]/50 space-y-1.5">
          <div className="flex items-center justify-between text-xs uppercase text-[#3730A3]">
            <span>Доступно к выводу</span>
            <Wallet className="w-4 h-4 text-[#5250F7]" />
          </div>
          <div className="text-2xl font-bold text-[#111111] tabular-nums">
            {formatRub(Math.round(availableTotal))} ₽
          </div>
          <p className="text-xs text-[#4338CA]">
            {availableCount} смен · сумма к получению · автоматическая выплата от Horeca.tech
          </p>
        </div>

        <div className="card !p-5 border-[#84CC16]/30 bg-[#ECFCCB]/40 space-y-1.5">
          <div className="flex items-center justify-between text-xs uppercase text-[#3F6212]">
            <span>Выплачено</span>
            <CheckCircle2 className="w-4 h-4 text-[#65A30D]" />
          </div>
          <div className="text-2xl font-bold text-[#1A2E05] tabular-nums">
            {formatRub(Math.round(paidTotal))} ₽
          </div>
          <p className="text-xs text-[#3F6212]/90">
            {paidCount} оплаченных смен · чек НПД сформирован
          </p>
        </div>
      </div>

      {/* Сводка: Доход / Расходы (комиссия платформы и налог) / К получению */}
      {rows.length > 0 && (
        <section className="rounded-2xl bg-[#F4F4F5]/80 px-5 py-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-black/50">
                Доход {initialTaxStatus === "IP" ? "(по сменам)" : "(чек НПД)"}
              </div>
              <div className="text-lg font-semibold text-[#111111] mt-0.5">
                {formatRub(Math.round(totalGross))} ₽
              </div>
              <div className="text-[11px] text-black/45">Полная сумма за {rows.length} смен</div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-black/50">
                Расходы внутри
              </div>
              <div className="text-lg font-semibold text-[#111111] mt-0.5">
                −{formatRub(Math.round(totalCommission + totalNpdTax))} ₽
              </div>
              <div className="text-[11px] text-black/55">
                Комиссия {PLATFORM_COMMISSION_PCT}%: −{formatRub(Math.round(totalCommission))} ₽
                {initialTaxStatus !== "IP"
                  ? ` · налог 6%: −${formatRub(Math.round(totalNpdTax))} ₽`
                  : " · налог по режиму ИП"}
              </div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-black/50">
                К получению на карту / СБП
              </div>
              <div className="text-lg font-semibold text-[#111111] mt-0.5">
                {formatRub(Math.round(totalPayoutToCard))} ₽
              </div>
              <div className="text-[11px] text-black/45">За вычетом комиссии {PLATFORM_COMMISSION_PCT}%</div>
            </div>

            <div>
              <div className="text-[11px] uppercase tracking-wide text-black/50">
                {initialTaxStatus !== "IP" ? "Чистыми после налога НПД" : "Итого к выплате"}
              </div>
              <div className="text-lg font-semibold text-[#111111] mt-0.5">
                {formatRub(Math.round(totalNetAfterTax))} ₽
              </div>
              <div className="text-[11px] text-black/45">
                {initialTaxStatus !== "IP" ? "С учётом 6% в «Мой налог»" : "Без учёта налогов ИП"}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Статус реквизитов для автовыплат (все данные заполняются в одном месте — в профиле) */}
      <section id="requisites" className="card !p-5 space-y-3 scroll-mt-24">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="section-title">Данные для получения выплат</h2>
              {reqCheck.ready ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Готово к выплатам
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/65 text-xs font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Нужно заполнить в профиле
                </span>
              )}
              {wp?.jumpContractorId && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  Jump.Finance пройден, можете получать автовыплаты
                </span>
              )}
              {wp?.npdStatus === "ACTIVE" && initialTaxStatus !== "IP" && (
                <span className="badge-success">НПД активен</span>
              )}
            </div>

            {reqCheck.ready ? (
              <div className="text-xs text-black/65 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Получатель: <b className="text-[#111111]">{user.name}</b>
                </span>
                {wp?.inn && (
                  <span>
                    ИНН: <b className="font-mono text-[#111111]">{wp.inn}</b>
                  </span>
                )}
                <span>
                  Куда: <b className="text-[#111111]">{reqCheck.summary}</b>
                </span>
              </div>
            ) : (
              <p className="text-xs text-black/60">
                Чтобы автоматически получать выплаты после закрытия смен, заполните в профиле:{" "}
                <b className="text-[#111111]">{reqCheck.missing.join(", ")}</b>.
              </p>
            )}
          </div>

          <Link
            href="/profile?edit=1#payout-requisites"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors shrink-0"
          >
            {reqCheck.ready ? "Изменить в профиле" : "Заполнить в профиле"}
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>

      {/* История начислений */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-5 sm:gap-x-6 gap-y-1 border-b border-black/[0.08]">
          {(
            [
              { key: "all" as const, label: "Все начисления", count: rows.length },
              { key: "frozen" as const, label: "Заморожено", count: frozenCount },
              { key: "available" as const, label: "Доступно к выводу", count: availableCount },
              { key: "paid" as const, label: "Выплачено", count: paidCount },
            ]
          ).map((t) => {
            const active = activeTab === t.key;
            return (
              <Link
                key={t.key}
                href={t.key === "all" ? "/finance" : `/finance?tab=${t.key}`}
                className={`inline-flex items-center gap-1.5 pb-3 text-sm whitespace-nowrap -mb-px border-b-2 transition-colors ${
                  active
                    ? "border-[#111111] text-[#111111] font-medium"
                    : "border-transparent text-black/45 hover:text-[#111111]"
                }`}
              >
                <span>{t.label}</span>
                <span className="text-xs tabular-nums text-black/40">{t.count}</span>
              </Link>
            );
          })}
        </div>

        {visibleRows.length === 0 ? (
          <div className="card text-center py-10 text-sm text-ink-500">
            Начислений в этой категории пока нет.{" "}
            <Link href="/feed" className="text-[#111111] font-medium underline">
              Открыть ленту смен
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleRows.map((r) => (
              <li key={r.app.id} className="card !p-4 flex items-center justify-between gap-4 flex-wrap">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="badge-neutral">{r.app.shift.position.name}</span>
                    {r.stage === "FROZEN" && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/[0.06] text-black/65 text-xs font-medium">
                        <Lock className="w-3 h-3" />
                        Заморожено до закрытия смены
                      </span>
                    )}
                    {r.stage === "AVAILABLE" && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                        <Wallet className="w-3 h-3" />
                        {r.isAgencyShift
                          ? `Выплата через агентство${r.app.agency?.name ? ` «${r.app.agency.name}»` : ""}`
                          : r.app.payoutStatus === "PROCESSING"
                            ? "В обработке Jump.Finance"
                            : "Доступно к выводу · выплата Jump.Finance"}
                      </span>
                    )}
                    {r.stage === "PAID" && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        Выплачено
                      </span>
                    )}
                    {r.app.jumpReceiptUrl && (
                      <a
                        href={r.app.jumpReceiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-[#4F46E5] hover:underline"
                      >
                        Чек / Акт →
                      </a>
                    )}
                  </div>
                  {r.app.payoutError && r.stage !== "PAID" && (
                    <div className="text-[11px] text-black/55">
                      Статус выплаты: {r.app.payoutError}
                    </div>
                  )}

                  <Link
                    href={`/shift/${r.app.shift.id}`}
                    className="font-semibold text-ink-900 hover:underline block"
                  >
                    {r.app.shift.title}
                  </Link>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {shiftLabel(r.app.shift.shiftStart, r.app.shift.shiftEnd)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {r.hours} ч {r.stage === "FROZEN" ? "(план)" : "(факт)"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="w-3.5 h-3.5" />
                      {r.employerName}
                    </span>
                  </div>

                  {/* Прозрачная разбивка: Доход (чек НПД) → Расходы (комиссия платформы + налог) → К получению */}
                  <div className="mt-2 rounded-xl bg-[#F4F4F5]/80 px-3 py-2 text-xs text-black/65 flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                    <span>
                      Доход{initialTaxStatus !== "IP" ? " (чек НПД)" : ""}:{" "}
                      <b className="text-[#111111]">{formatRub(Math.round(r.breakdown.grossAmount))} ₽</b>
                    </span>
                    <span>
                      Расходы: комиссия {r.breakdown.commissionPct}%{" "}
                      <b className="text-[#111111]">−{formatRub(Math.round(r.breakdown.platformCommission))} ₽</b>
                      {initialTaxStatus !== "IP" ? (
                        <>
                          {" · "}налог {r.breakdown.taxPct}%{" "}
                          <b className="text-[#111111]">−{formatRub(Math.round(r.breakdown.npdTaxAmount))} ₽</b>
                        </>
                      ) : (
                        <> · налог по режиму ИП</>
                      )}
                    </span>
                    {initialTaxStatus !== "IP" && (
                      <span className="text-black/50">
                        После налога:{" "}
                        <b className="text-[#111111]">{formatRub(Math.round(r.breakdown.netAfterTax))} ₽</b>
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[11px] text-black/45">К получению</div>
                  <div className="text-xl font-bold text-ink-900 tabular-nums">
                    {formatRub(Math.round(r.breakdown.payoutToCard))} ₽
                  </div>
                  {r.hourlyRate > 0 && (
                    <div className="text-xs text-ink-400 tabular-nums">
                      {formatRub(r.hourlyRate)} ₽/ч
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
