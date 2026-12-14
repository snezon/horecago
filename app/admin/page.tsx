import {
  CheckCircle2,
  Clock,
  FileCode2,
  FileText,
  Landmark,
  Receipt,
  TrendingUp,
  Wallet,
  ExternalLink,
  QrCode,
} from "lucide-react";
import { prisma } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/guards";
import {
  calculateDepositInvoiceBreakdown,
  PLATFORM_COMMISSION_PCT,
  roundRub,
} from "@/lib/domain/finance";
import { agencySettlementMonthLabel } from "@/lib/domain/agency-settlements";
import { commissionUpdNumber } from "@/lib/domain/diadoc-upd";
import { fetchTbankAccountBalance } from "@/lib/domain/tbank-api";
import { formatRub } from "@/lib/datetime";
import { AdminNav } from "./AdminNav";
import { CopyButton } from "./CopyButton";
import {
  cancelAgencyPayoutAction,
  generateAgencySettlementsNowAction,
  markAgencyPayoutPaidAction,
  toggleAgencySettlementEdoAction,
  toggleInvoiceEdoSentAction,
} from "./actions";

export const dynamic = "force-dynamic";

function fmtExact(n: number): string {
  return n.toLocaleString("ru-RU", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function fmtDateRu(d: Date): string {
  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}

export default async function PlatformAdminFinancePage() {
  await requirePlatformAdmin();

  const [
    creditedInvoices,
    clientOrgs,
    jumpPayouts,
    agencySettlements,
    agencyPayoutRequests,
    tbankBalance,
  ] = await Promise.all([
    prisma.hotelDepositInvoice.findMany({
      where: { status: "CREDITED" },
      include: {
        org: {
          select: {
            id: true,
            name: true,
            legalName: true,
            inn: true,
            kpp: true,
            edoId: true,
            directBalanceRub: true,
          },
        },
      },
      orderBy: [{ creditedAt: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    prisma.org.findMany({
      where: { type: "CLIENT" },
      select: { id: true, name: true, directBalanceRub: true },
    }),
    prisma.application.findMany({
      where: {
        agencyId: null,
        OR: [{ jumpPaymentId: { not: null } }, { payoutStatus: { in: ["PROCESSING", "PAID"] } }],
      },
      include: {
        worker: {
          select: {
            name: true,
            email: true,
            workerProfile: { select: { inn: true, taxStatus: true } },
          },
        },
        shift: {
          select: {
            title: true,
            org: { select: { name: true, legalName: true } },
          },
        },
      },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      take: 150,
    }),
    prisma.agencyMonthlySettlement.findMany({
      include: {
        agencyOrg: {
          select: {
            id: true,
            name: true,
            legalName: true,
            inn: true,
            kpp: true,
            edoId: true,
          },
        },
      },
      orderBy: [{ year: "desc" }, { month: "desc" }, { createdAt: "desc" }],
      take: 100,
    }),
    prisma.agencyPayoutRequest.findMany({
      where: { status: { not: "CANCELLED" } },
      include: {
        agencyOrg: {
          select: { id: true, name: true, legalName: true, inn: true, kpp: true },
        },
      },
      orderBy: [{ status: "desc" }, { createdAt: "desc" }],
      take: 80,
    }),
    fetchTbankAccountBalance(),
  ]);

  // Сортируем УПД: сначала неотправленные в ЭДО, затем уже отправленные
  const sortedInvoices = [...creditedInvoices].sort((a, b) => {
    const aSent = a.edoSentAt ? 1 : 0;
    const bSent = b.edoSentAt ? 1 : 0;
    if (aSent !== bSent) return aSent - bSent;
    const aTs = (a.creditedAt ?? a.createdAt).getTime();
    const bTs = (b.creditedAt ?? b.createdAt).getTime();
    return bTs - aTs;
  });

  const pendingEdoCount = sortedInvoices.filter((i) => !i.edoSentAt).length;

  // Финансовые итоги платформы:
  // Пополнения отелей зачисляются 100% на кошелёк (0% комиссии на входе),
  // а комиссия платформы (5%, включая эквайринг) удерживается при выплатах по сменам.
  let totalTopUpRub = 0;
  for (const inv of creditedInvoices) {
    totalTopUpRub = roundRub(totalTopUpRub + inv.amountRub);
  }

  let totalGrossCommissionRub = 0;
  let totalCommissionVatRub = 0;
  let totalCommissionWithoutVatRub = 0;
  let totalJumpPayoutsRub = 0;
  for (const p of jumpPayouts) {
    if (p.payoutStatus !== "PAID" && p.payoutStatus !== "PROCESSING") continue;
    const grossRub = p.hotelWalletChargedRub || 0;
    const commPct = p.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT;
    const b = calculateDepositInvoiceBreakdown(grossRub, commPct);
    totalJumpPayoutsRub = roundRub(totalJumpPayoutsRub + b.workerPayoutAmount);
    totalGrossCommissionRub = roundRub(totalGrossCommissionRub + b.commissionAmount);
    totalCommissionVatRub = roundRub(totalCommissionVatRub + b.commissionVatAmount);
    totalCommissionWithoutVatRub = roundRub(totalCommissionWithoutVatRub + b.commissionWithoutVat);
  }
  for (const s of agencySettlements) {
    totalGrossCommissionRub = roundRub(totalGrossCommissionRub + s.commissionAmountRub);
    totalCommissionVatRub = roundRub(totalCommissionVatRub + s.commissionVatRub);
    totalCommissionWithoutVatRub = roundRub(totalCommissionWithoutVatRub + s.commissionWithoutVatRub);
  }
  const pendingAgencyEdoCount = agencySettlements.filter((s) => !s.edoSentAt).length;
  const pendingAgencyPayoutCount = agencyPayoutRequests.filter((r) => r.status === "PENDING").length;

  const totalJumpBankCommissionRub = roundRub(
    jumpPayouts.reduce((s, p) => s + (p.jumpBankCommissionRub || 0), 0),
  );
  const paidJumpCount = jumpPayouts.filter((p) => p.payoutStatus === "PAID").length;

  const netCommissionAfterJumpRub = roundRub(
    totalGrossCommissionRub - totalJumpBankCommissionRub,
  );
  const netCommissionAfterVatAndJumpRub = roundRub(
    totalCommissionWithoutVatRub - totalJumpBankCommissionRub,
  );

  const totalHotelWalletsRub = clientOrgs.reduce((s, o) => s + (o.directBalanceRub || 0), 0);
  const bankVsWalletsDiff =
    tbankBalance !== null ? roundRub(tbankBalance.balanceRub - totalHotelWalletsRub) : null;

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-500 mb-1">
            Админка платформы · Horeca.tech
          </div>
          <h1 className="text-3xl font-bold text-ink-900">Финансы, комиссия и УПД (ЭДО)</h1>
        </div>
        <AdminNav active="finance" />
      </div>

      {/* 1. КЛЮЧЕВЫЕ ПОКАЗАТЕЛИ КОМИССИИ И СВЕРКА Р/С */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500 flex items-center gap-1.5">
            <Receipt className="w-3.5 h-3.5 text-[#5250F7]" />
            Комиссия платформы ({PLATFORM_COMMISSION_PCT}%)
          </div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {fmtExact(totalGrossCommissionRub)} ₽
          </div>
          <div className="text-xs text-ink-500 mt-1 tabular-nums">
            Без НДС: {fmtExact(totalCommissionWithoutVatRub)} ₽ · НДС 5%: {fmtExact(totalCommissionVatRub)} ₽
          </div>
          <div className="text-[11px] text-black/45 mt-0.5 tabular-nums">
            Пополнений отелей: {formatRub(Math.round(totalTopUpRub))} ₽ ({creditedInvoices.length})
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#5250F7]" />
            Эквайринг Jump (СБП / р/с)
          </div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {fmtExact(totalJumpBankCommissionRub)} ₽
          </div>
          <div className="text-xs text-ink-500 mt-1 tabular-nums">
            Выплачено самозанятым: {formatRub(Math.round(totalJumpPayoutsRub))} ₽ ({paidJumpCount})
          </div>
          <div className="text-[11px] text-black/45 mt-0.5">
            Оплачивается из комиссии платформы
          </div>
        </div>

        <div className="card !p-4 border-[#C7D2FE] bg-[#EEF2FF]/40">
          <div className="text-xs uppercase text-[#3730A3] flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-[#5250F7]" />
            Чистая маржа платформы
          </div>
          <div className="text-2xl font-bold text-[#111111] mt-1 tabular-nums">
            {fmtExact(netCommissionAfterVatAndJumpRub)} ₽
          </div>
          <div className="text-xs text-[#4338CA] mt-1 tabular-nums">
            До НДС 5%: {fmtExact(netCommissionAfterJumpRub)} ₽
          </div>
          <div className="text-[11px] text-black/50 mt-0.5">
            Комиссия без НДС − эквайринг Jump
          </div>
        </div>

        <div className="card !p-4">
          <div className="text-xs uppercase text-ink-500 flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-[#5250F7]" />
            Сверка р/с {tbankBalance ? `••••${tbankBalance.accountNumber.slice(-4)}` : "Т-Банк"}
          </div>
          <div className="text-2xl font-bold text-ink-900 mt-1 tabular-nums">
            {tbankBalance ? `${fmtExact(tbankBalance.balanceRub)} ₽` : "—"}
          </div>
          <div className="text-xs text-ink-500 mt-1 tabular-nums">
            Кошельки отелей: <b className="text-ink-900">{formatRub(totalHotelWalletsRub)} ₽</b>
          </div>
          {bankVsWalletsDiff !== null && (
            <div
              className={`text-[11px] mt-0.5 font-medium tabular-nums ${
                bankVsWalletsDiff >= 0 ? "text-[#3F6212]" : "text-[#9F1239]"
              }`}
            >
              {bankVsWalletsDiff >= 0
                ? `Запас на р/с: +${fmtExact(bankVsWalletsDiff)} ₽`
                : `Не хватает на р/с: ${fmtExact(bankVsWalletsDiff)} ₽`}
            </div>
          )}
        </div>
      </div>

      {/* 1.5. ЗАЯВКИ HR-АГЕНТСТВ НА ВЫПЛАТУ (QR ДЛЯ Т-БИЗНЕСА + ФАЙЛ 1С + АВТО-ОПЛАЧЕНО ПО ВЫПИСКЕ) */}
      <section className="card space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="section-title">Заявки HR-агентств на выплату (QR Т-Бизнес / 1С)</h2>
              {pendingAgencyPayoutCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                  <Clock className="w-3 h-3" />
                  К оплате: {pendingAgencyPayoutCount}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  Нет открытых заявок
                </span>
              )}
            </div>
            <p className="text-xs text-black/55 mt-1">
              При запросе выплаты в Telegram сразу приходит ГОСТ-QR код. Отсканируйте его в приложении Т-Бизнес (или загрузите файл 1С) — после списания статус «Оплачено» проставится автоматически по выписке Т-Банка.
            </p>
          </div>
        </div>

        {agencyPayoutRequests.length === 0 ? (
          <div className="py-6 text-center text-sm text-ink-500">
            Заявок на выплату от HR-агентств пока нет.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2.5 pr-3">HR-агентство</th>
                  <th className="py-2.5 pr-3">Заявка и смены</th>
                  <th className="py-2.5 pr-3 text-right">К переводу (95%)</th>
                  <th className="py-2.5 pr-3">Статус</th>
                  <th className="py-2.5 text-right">Оплата</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {agencyPayoutRequests.map((pr) => {
                  const legalName = pr.agencyOrg.legalName || pr.agencyOrg.name;
                  return (
                    <tr key={pr.id} className={pr.status === "PAID" ? "opacity-75" : ""}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-ink-900">{legalName}</div>
                        <div className="text-xs font-mono text-black/50">
                          ИНН {pr.agencyOrg.inn || "—"}
                          {pr.agencyOrg.kpp ? ` / КПП ${pr.agencyOrg.kpp}` : ""}
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="font-medium text-ink-900 tabular-nums">{pr.requestNumber}</div>
                        <div className="text-xs text-black/50 tabular-nums">
                          {fmtDateRu(pr.createdAt)} · {pr.shiftsCount} смен ({pr.confirmedHours} ч)
                        </div>
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap tabular-nums">
                        <div className="font-semibold text-ink-900">{fmtExact(pr.netPayoutRub)} ₽</div>
                        <div className="text-[11px] text-black/45">
                          оборот {formatRub(Math.round(pr.grossAmountRub))} ₽ · −{pr.commissionPct}% ({fmtExact(pr.commissionAmountRub)} ₽)
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {pr.status === "PAID" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            {pr.bankOperationId ? "Оплачено (Т-Банк)" : "Оплачено"}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                            <Clock className="w-3 h-3" />
                            К оплате
                          </span>
                        )}
                      </td>

                      <td className="py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <a
                            href={`/api/admin/agency-payouts/${pr.id}/qr`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-3 py-1 text-xs font-medium text-white hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
                          >
                            <QrCode className="w-3 h-3" />
                            QR-код
                          </a>
                          <a
                            href={`/api/admin/agency-payouts/${pr.id}/1c`}
                            className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-black/10 transition-colors whitespace-nowrap"
                          >
                            <FileText className="w-3 h-3" />
                            1С .txt
                          </a>
                          {pr.status === "PENDING" && (
                            <>
                              <form action={markAgencyPayoutPaidAction} className="inline-flex">
                                <input type="hidden" name="requestId" value={pr.id} />
                                <button
                                  type="submit"
                                  className="inline-flex items-center gap-1 rounded-full border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-black/70 hover:bg-[#F4F4F5] hover:text-[#111111] transition-colors whitespace-nowrap"
                                >
                                  Оплачено
                                </button>
                              </form>
                              <form action={cancelAgencyPayoutAction} className="inline-flex">
                                <input type="hidden" name="requestId" value={pr.id} />
                                <button
                                  type="submit"
                                  className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-2 py-1 text-xs text-black/45 hover:text-[#111111] transition-colors whitespace-nowrap"
                                >
                                  Отменить
                                </button>
                              </form>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. ЕЖЕМЕСЯЧНЫЕ УПД НА КОМИССИЮ 5% ДЛЯ HR-АГЕНТСТВ (АВТОГЕНЕРАЦИЯ 1-ГО ЧИСЛА) */}
      <section className="card space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="section-title">
                Документы и УПД для HR-агентств (комиссия {PLATFORM_COMMISSION_PCT}%)
              </h2>
              {pendingAgencyEdoCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                  <Clock className="w-3 h-3" />
                  Отправить в ЭДО: {pendingAgencyEdoCount}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  Все УПД агентств отправлены
                </span>
              )}
            </div>
            <p className="text-xs text-black/55 mt-1">
              Формируются автоматически 1-го числа каждого месяца за закрытые смены прошлого месяца (Отчёт агента PDF + УПД 5% в PDF и XML ФНС 5.03).
            </p>
          </div>

          <form action={generateAgencySettlementsNowAction} className="inline-flex">
            <input type="hidden" name="period" value="" />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-xs font-medium text-white hover:bg-[#2A2A2A] transition-colors"
            >
              Сформировать за прошлый месяц
            </button>
          </form>
        </div>

        {agencySettlements.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-500">
            Ежемесячных пакетов по HR-агентствам пока нет. Они появятся автоматически 1-го числа или по кнопке выше.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2.5 pr-3">HR-агентство</th>
                  <th className="py-2.5 pr-3">ИНН / КПП</th>
                  <th className="py-2.5 pr-3">Период и УПД</th>
                  <th className="py-2.5 pr-3 text-right">Комиссия ({PLATFORM_COMMISSION_PCT}%)</th>
                  <th className="py-2.5 pr-3">Статус ЭДО</th>
                  <th className="py-2.5 text-right">Действия для бухгалтерии</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {agencySettlements.map((s) => {
                  const buyerName = s.agencyOrg.legalName || s.agencyOrg.name;
                  const inn = s.agencyOrg.inn?.trim() || "";
                  const kpp = s.agencyOrg.kpp?.trim() || "";
                  const edoId = s.agencyOrg.edoId?.trim() || "";
                  const monthLabel = agencySettlementMonthLabel(s.year, s.month);
                  const docDateRu = fmtDateRu(s.periodTo);

                  const accountantMsg = [
                    `Отправьте, пожалуйста, УПД в ЭДО HR-агентству:`,
                    `${buyerName}, ИНН ${inn || "не указан"}${kpp ? `, КПП ${kpp}` : ""}${edoId ? ` (ЭДО ID: ${edoId})` : ""}.`,
                    `УПД № ${s.updNumber} от ${docDateRu} на сумму ${fmtExact(s.commissionAmountRub)} ₽ (в т.ч. НДС ${s.commissionVatPct}% — ${fmtExact(s.commissionVatRub)} ₽) — комиссия сервиса ${s.commissionPct}% за ${monthLabel} по Отчёту № ${s.docNumber} (оборот ${formatRub(Math.round(s.grossAmountRub))} ₽, ${s.shiftsCount} смен).`,
                    `Файл УПД и Отчёт прикрепляю.`,
                  ].join(" ");

                  return (
                    <tr key={s.id} className={s.edoSentAt ? "opacity-75" : ""}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-ink-900">{buyerName}</div>
                        {s.agencyOrg.legalName && s.agencyOrg.legalName !== s.agencyOrg.name && (
                          <div className="text-xs text-black/45">{s.agencyOrg.name}</div>
                        )}
                        {edoId && (
                          <div className="text-[11px] font-mono text-black/45 mt-0.5">
                            ЭДО: {edoId}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {inn ? (
                          <div className="space-y-1">
                            <div className="font-mono text-xs font-semibold text-ink-900">
                              {inn}
                              {kpp ? <span className="font-normal text-black/50"> / {kpp}</span> : null}
                            </div>
                            <CopyButton
                              text={inn}
                              label="Копировать ИНН"
                              copiedLabel="ИНН скопирован"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4F46E5] hover:underline"
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-black/45">ИНН не заполнен</span>
                        )}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="font-medium text-ink-900">{monthLabel}</div>
                        <div className="text-xs text-black/50 tabular-nums">
                          {s.updNumber} · {s.shiftsCount} смен ({s.confirmedHours} ч)
                        </div>
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap tabular-nums">
                        <div className="font-semibold text-ink-900">
                          {fmtExact(s.commissionAmountRub)} ₽
                        </div>
                        <div className="text-[11px] text-black/45">
                          в т.ч. НДС {s.commissionVatPct}%: {fmtExact(s.commissionVatRub)} ₽
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {s.edoSentAt ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            Отправлено {fmtDateRu(s.edoSentAt)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                            <Clock className="w-3 h-3" />
                            Отправить в ЭДО
                          </span>
                        )}
                      </td>

                      <td className="py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <CopyButton
                            text={accountantMsg}
                            label="Текст бухгалтеру"
                            copiedLabel="Текст скопирован!"
                          />
                          <a
                            href={`/api/agency/settlements/${s.id}/report`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-black/10 transition-colors whitespace-nowrap"
                          >
                            <FileText className="w-3 h-3" />
                            Отчёт
                          </a>
                          <a
                            href={`/api/agency/settlements/${s.id}/upd?format=xml`}
                            className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
                          >
                            <FileCode2 className="w-3 h-3" />
                            XML
                          </a>
                          <a
                            href={`/api/agency/settlements/${s.id}/upd?format=pdf`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-black/10 transition-colors whitespace-nowrap"
                          >
                            <FileText className="w-3 h-3" />
                            УПД PDF
                          </a>
                          <form action={toggleAgencySettlementEdoAction} className="inline-flex">
                            <input type="hidden" name="settlementId" value={s.id} />
                            <input type="hidden" name="sent" value={s.edoSentAt ? "0" : "1"} />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 rounded-full border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-black/70 hover:bg-[#F4F4F5] hover:text-[#111111] transition-colors whitespace-nowrap"
                            >
                              {s.edoSentAt ? "Вернуть" : "Отправлено"}
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. ОЧЕРЕДЬ УПД НА ОТПРАВКУ В БУХГАЛТЕРИЮ / ЭДО */}
      <section className="card space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="section-title">УПД на комиссию — передача в бухгалтерию (ЭДО)</h2>
              {pendingEdoCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                  <Clock className="w-3 h-3" />
                  Надо отправить: {pendingEdoCount}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  Все УПД отправлены в ЭДО
                </span>
              )}
            </div>
            <p className="text-xs text-black/55 mt-1">
              Здесь собраны все пополненные отелями счета с их ИНН и готовыми файлами УПД. Нажмите «Текст бухгалтеру», скачайте XML/PDF и прикрепите файл в переписку с бухгалтерией.
            </p>
          </div>
        </div>

        {sortedInvoices.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-500">
            Пополненных счетов пока нет.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2.5 pr-3">Отель / Плательщик</th>
                  <th className="py-2.5 pr-3">ИНН / КПП</th>
                  <th className="py-2.5 pr-3">Счёт и дата</th>
                  <th className="py-2.5 pr-3 text-right">Комиссия ({PLATFORM_COMMISSION_PCT}%)</th>
                  <th className="py-2.5 pr-3">Статус ЭДО</th>
                  <th className="py-2.5 text-right">Действия для бухгалтерии</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {sortedInvoices.map((inv) => {
                  const b = calculateDepositInvoiceBreakdown(inv.amountRub, PLATFORM_COMMISSION_PCT);
                  const updNum = commissionUpdNumber(inv.invoiceNumber);
                  const updDate = inv.creditedAt ?? inv.createdAt;
                  const updDateRu = fmtDateRu(updDate);
                  const buyerName = inv.org.legalName || inv.org.name;
                  const inn = inv.org.inn?.trim() || "";
                  const kpp = inv.org.kpp?.trim() || "";
                  const edoId = inv.org.edoId?.trim() || "";

                  const accountantMessage = [
                    `Отправьте, пожалуйста, УПД в ЭДО:`,
                    `${buyerName}, ИНН ${inn || "не указан"}${kpp ? `, КПП ${kpp}` : ""}${edoId ? ` (ЭДО ID: ${edoId})` : ""}.`,
                    `УПД № ${updNum} от ${updDateRu} на сумму ${fmtExact(b.commissionAmount)} ₽ (в т.ч. НДС ${b.commissionVatPct}% — ${fmtExact(b.commissionVatAmount)} ₽) за пополнение по счёту ${inv.invoiceNumber} (${formatRub(inv.amountRub)} ₽).`,
                    `Файл УПД прикрепляю.`,
                  ].join(" ");

                  return (
                    <tr key={inv.id} className={inv.edoSentAt ? "opacity-75" : ""}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-ink-900">{buyerName}</div>
                        {inv.org.legalName && inv.org.legalName !== inv.org.name && (
                          <div className="text-xs text-black/45">{inv.org.name}</div>
                        )}
                        {edoId && (
                          <div className="text-[11px] font-mono text-black/45 mt-0.5">
                            ЭДО: {edoId}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {inn ? (
                          <div className="space-y-1">
                            <div className="font-mono text-xs font-semibold text-ink-900">
                              {inn}
                              {kpp ? <span className="font-normal text-black/50"> / {kpp}</span> : null}
                            </div>
                            <CopyButton
                              text={inn}
                              label="Копировать ИНН"
                              copiedLabel="ИНН скопирован"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4F46E5] hover:underline"
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-[#9F1239]">ИНН не заполнен</span>
                        )}
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="font-medium text-ink-900 tabular-nums">{updNum}</div>
                        <div className="text-xs text-black/50 tabular-nums">
                          {updDateRu} · счёт {inv.invoiceNumber} ({formatRub(inv.amountRub)} ₽)
                        </div>
                      </td>

                      <td className="py-3 pr-3 text-right whitespace-nowrap tabular-nums">
                        <div className="font-semibold text-ink-900">{fmtExact(b.commissionAmount)} ₽</div>
                        <div className="text-[11px] text-black/45">
                          в т.ч. НДС {b.commissionVatPct}%: {fmtExact(b.commissionVatAmount)} ₽
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        {inv.edoSentAt ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            Отправлено {fmtDateRu(inv.edoSentAt)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                            <Clock className="w-3 h-3" />
                            Отправить в ЭДО
                          </span>
                        )}
                      </td>

                      <td className="py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <CopyButton
                            text={accountantMessage}
                            label="Текст бухгалтеру"
                            copiedLabel="Текст скопирован!"
                            title="Скопировать готовое сообщение с ИНН и параметрами УПД для бухгалтерии"
                          />
                          <a
                            href={`/api/admin/deposit-invoice/${inv.id}/upd?format=xml`}
                            className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
                            title="Скачать XML УПД 5.03 для отправки в Диадок / СБИС"
                          >
                            <FileCode2 className="w-3 h-3" />
                            XML
                          </a>
                          <a
                            href={`/api/admin/deposit-invoice/${inv.id}/upd`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F5] px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-black/10 transition-colors whitespace-nowrap"
                          >
                            <FileText className="w-3 h-3" />
                            PDF
                          </a>
                          <form action={toggleInvoiceEdoSentAction} className="inline-flex">
                            <input type="hidden" name="invoiceId" value={inv.id} />
                            <input type="hidden" name="sent" value={inv.edoSentAt ? "0" : "1"} />
                            <button
                              type="submit"
                              className="inline-flex items-center gap-1 rounded-full border border-black/15 bg-white px-2.5 py-1 text-xs font-medium text-black/70 hover:bg-[#F4F4F5] hover:text-[#111111] transition-colors whitespace-nowrap"
                            >
                              {inv.edoSentAt ? "Вернуть" : "Отметить отправленным"}
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. ЖУРНАЛ ВЫПЛАТ JUMP.FINANCE И РЕАЛЬНОГО ЭКВАЙРИНГА */}
      <section className="card space-y-4">
        <div>
          <h2 className="section-title">Выплаты Jump.Finance и реальный эквайринг</h2>
          <p className="text-xs text-black/55 mt-1">
            Все автовыплаты самозанятым/ИП с фактической банковской комиссией Jump (`commission_bank`) и чеками ФНС НПД.
          </p>
        </div>

        {jumpPayouts.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-500">
            Проведённых выплат через Jump.Finance пока нет.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2 pr-3">Дата</th>
                  <th className="py-2 pr-3">Отель / Смена</th>
                  <th className="py-2 pr-3">Исполнитель (ИНН)</th>
                  <th className="py-2 pr-3 text-right">Выплата</th>
                  <th className="py-2 pr-3 text-right">Эквайринг Jump</th>
                  <th className="py-2 pr-3">Статус</th>
                  <th className="py-2 text-right">Чек ФНС</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {jumpPayouts.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-ink-600 tabular-nums">
                      {fmtDateRu(p.paidAt ?? p.createdAt)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-ink-900">
                        {p.shift.org?.name || "Отель"}
                      </div>
                      <div className="text-xs text-black/50">{p.shift.title}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-ink-900">
                        {p.worker.name || p.worker.email}
                      </div>
                      <div className="text-xs font-mono text-black/45">
                        {p.worker.workerProfile?.inn || "—"}
                        {p.jumpPaymentId ? ` · Jump #${p.jumpPaymentId}` : ""}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {formatRub(p.hotelWalletChargedRub)} ₽
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums whitespace-nowrap text-ink-700">
                      {p.jumpBankCommissionRub > 0 ? `${fmtExact(p.jumpBankCommissionRub)} ₽` : "—"}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {p.payoutStatus === "PAID" ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                          <CheckCircle2 className="w-3 h-3" />
                          Выплачено
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
                          <Clock className="w-3 h-3" />
                          В обработке
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {p.jumpReceiptUrl ? (
                        <a
                          href={p.jumpReceiptUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline"
                        >
                          Чек НПД
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-black/35">—</span>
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
