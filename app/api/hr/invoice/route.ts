import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import {
  PLATFORM_COMMISSION_PCT,
  calculateDepositInvoiceBreakdown,
} from "@/lib/domain/finance";
import {
  getPlatformBankRequisites,
  renderTbankInvoiceHeaderHtml,
} from "@/lib/domain/platform-requisites";
import {
  formatRub,
  mskMonthBounds,
  mskYmd,
  parseMskDateEnd,
  parseMskDateStart,
} from "@/lib/datetime";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtMoney(n: number): string {
  return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (user.role !== "HR") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const url = new URL(req.url);
  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const from = parseMskDateStart(url.searchParams.get("from")) ?? monthBounds.start;
  const to = parseMskDateEnd(url.searchParams.get("to")) ?? monthBounds.end;
  const onlyUnpaid = url.searchParams.get("only") !== "all";

  const ts = await buildHotelTimesheet({ orgId: ctx.org.id, from, to });
  const fromStr = mskYmd(from);
  const toStr = mskYmd(to);

  // Единый счёт Horeca.tech включает все закрытые смены за период (и самостоятельных, и через HR-агентства)
  // ровно по ставкам отеля, без доплат сверху — агентская комиссия 10% уже включена в стоимость.
  const billableDetails = ts.details.filter(
    (d) => d.actualHours > 0 && (!onlyUnpaid ? true : d.payoutStatus !== "PAID"),
  );
  const directDetails = billableDetails.filter((d) => d.agencyId === null);
  const agencyDetails = billableDetails.filter((d) => d.agencyId !== null);

  const directHotelSum = Math.round(directDetails.reduce((s, d) => s + d.subtotal, 0) * 100) / 100;
  const agencyHotelSum = Math.round(agencyDetails.reduce((s, d) => s + d.totalWithVat, 0) * 100) / 100;
  const grandTotal = Math.round((directHotelSum + agencyHotelSum) * 100) / 100;
  const agentSplit = calculateDepositInvoiceBreakdown(grandTotal, PLATFORM_COMMISSION_PCT);

  const invoiceNum = `HT-${fromStr.replace(/-/g, "")}-${ctx.org.id.slice(-4).toUpperCase()}`;
  const todayRu = now.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });

  const detailRows = billableDetails.map((d) => ({
    workerName: d.workerName,
    sourceLabel: d.agencyId ? `Агентство «${d.agencyName}»` : `Самостоятельный (${d.workerInn || "ИНН не указан"})`,
    date: d.date.toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Europe/Moscow",
    }),
    position: d.positionName,
    department: d.departmentName,
    hours: d.actualHours,
    rate: d.hourlyRate,
    total: d.agencyId ? d.totalWithVat : d.subtotal,
  }));

  const payerName = ctx.org.legalName || ctx.org.name;
  const payerDetails = [
    payerName,
    ctx.org.inn ? `ИНН ${ctx.org.inn}` : null,
    ctx.org.kpp ? `КПП ${ctx.org.kpp}` : null,
    ctx.org.address || null,
  ]
    .filter(Boolean)
    .join(", ");

  const bankReq = getPlatformBankRequisites();
  const invoicePurpose = `Оплата по счёту № ${invoiceNum} от ${todayRu} за период ${fromStr}—${toStr} по агентской оферте (в т.ч. НДС ${agentSplit.commissionVatPct}% — ${fmtMoney(agentSplit.commissionVatAmount)} руб. с агентского вознаграждения).`;
  const bankTableHtml = await renderTbankInvoiceHeaderHtml({
    req: bankReq,
    amountRub: grandTotal,
    purpose: invoicePurpose,
    payerInn: ctx.org.inn,
  });

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Счёт на оплату № ${escHtml(invoiceNum)} — Horeca.tech</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 32px; background: #fff; font-size: 13px; line-height: 1.45; }
    .wrap { max-width: 820px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 20px; font-weight: 700; }
    .brand { font-weight: 700; font-size: 16px; }
    .brand span { color: #4F46E5; }
    .meta { margin-bottom: 18px; }
    .meta-row { display: flex; gap: 12px; margin-bottom: 6px; }
    .meta-k { width: 130px; color: #555; flex-shrink: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #d4d4d8; padding: 8px 10px; text-align: left; }
    th { background: #f4f4f5; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals { margin-top: 16px; margin-left: auto; width: 340px; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .totals .grand { border-top: 2px solid #111; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 15px; }
    .note { margin-top: 20px; padding: 12px 14px; background: #f4f4f5; border-radius: 10px; font-size: 12px; color: #333; }
    .actions { margin-bottom: 18px; display: flex; gap: 10px; }
    .btn { background: #111; color: #fff; border: 0; border-radius: 999px; padding: 9px 18px; font-size: 13px; cursor: pointer; }
    @media print { .actions { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="actions">
      <button class="btn" onclick="window.print()">Распечатать / Сохранить в PDF</button>
    </div>

    <div class="top">
      <div>
        <h1>Счёт на оплату № ${escHtml(invoiceNum)} от ${escHtml(todayRu)}</h1>
        <div style="color:#555;margin-top:4px;">Период отработанных смен: ${escHtml(fromStr)} — ${escHtml(toStr)}</div>
      </div>
      <div class="brand">Horeca<span>.tech</span></div>
    </div>

    ${bankTableHtml}

    <div class="meta">
      <div class="meta-row">
        <div class="meta-k">Получатель:</div>
        <div><b>${escHtml(bankReq.shortName)}</b>, ИНН ${escHtml(bankReq.inn)}, ОГРНИП ${escHtml(bankReq.ogrnip)}, р/с ${escHtml(bankReq.accountNumber)} в ${escHtml(bankReq.bankName)} (БИК ${escHtml(bankReq.bik)})</div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Плательщик:</div>
        <div><b>${escHtml(payerDetails)}</b></div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Основание:</div>
        <div>Агентский договор-оферта Horeca.tech (единый платёжный агент: организация расчётов с исполнителями и HR-агентствами; агентское вознаграждение ${PLATFORM_COMMISSION_PCT}% включено в стоимость)</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:36px;">№</th>
          <th>Наименование услуги / назначения платежа</th>
          <th class="num">Кол-во</th>
          <th class="num">Сумма, ₽</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>Возмещение расходов по привлечению персонала (самозанятые и HR-агентства) за закрытые смены (${escHtml(fromStr)} — ${escHtml(toStr)}) по реестру агента. Без НДС.</td>
          <td class="num">${detailRows.length} смен</td>
          <td class="num">${fmtMoney(agentSplit.workerPayoutAmount)}</td>
        </tr>
        <tr>
          <td>2</td>
          <td>Агентское вознаграждение (${PLATFORM_COMMISSION_PCT}% включено в цену смен), в т.ч. НДС ${agentSplit.commissionVatPct}% (${fmtMoney(agentSplit.commissionVatAmount)} руб.).</td>
          <td class="num">1 усл.</td>
          <td class="num">${fmtMoney(agentSplit.commissionAmount)}</td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div><span>Возмещение расходов (транзит):</span><b>${fmtMoney(agentSplit.workerPayoutAmount)} ₽</b></div>
      <div><span>Агентское вознаграждение (${PLATFORM_COMMISSION_PCT}% внутри):</span><b>${fmtMoney(agentSplit.commissionAmount)} ₽</b></div>
      <div><span>В т.ч. НДС (${agentSplit.commissionVatPct}% с комиссии):</span><b>${fmtMoney(agentSplit.commissionVatAmount)} ₽</b></div>
      <div class="grand"><span>Итого к оплате с р/с:</span><span>${fmtMoney(grandTotal)} ₽</span></div>
    </div>

    ${
      detailRows.length > 0
        ? `
    <h2 style="font-size:14px;margin-top:28px;margin-bottom:6px;">Реестр закрытых смен за период (${escHtml(fromStr)} — ${escHtml(toStr)})</h2>
    <table>
      <thead>
        <tr>
          <th>Дата</th>
          <th>Исполнитель / источник</th>
          <th>Должность · ЦФО</th>
          <th class="num">Часы</th>
          <th class="num">Ставка отеля</th>
          <th class="num">Сумма</th>
        </tr>
      </thead>
      <tbody>
        ${detailRows
          .map(
            (r) => `<tr>
          <td>${escHtml(r.date)}</td>
          <td>${escHtml(r.workerName)}<div style="color:#666;font-size:11px;">${escHtml(r.sourceLabel)}</div></td>
          <td>${escHtml(r.position)} <span style="color:#666;">· ${escHtml(r.department)}</span></td>
          <td class="num">${r.hours} ч</td>
          <td class="num">${formatRub(r.rate)} ₽</td>
          <td class="num"><b>${fmtMoney(r.total)} ₽</b></td>
        </tr>`,
          )
          .join("")}
      </tbody>
    </table>`
        : `<div class="note">За выбранный период нет неоплаченных закрытых смен.</div>`
    }

    <div class="note">
      <b>Назначение платежа для банка:</b> «Оплата по счёту № ${escHtml(invoiceNum)} от ${escHtml(todayRu)} по агентской оферте Horeca.tech за период ${escHtml(fromStr)}—${escHtml(toStr)}. Без НДС». После зачисления средств банковский API и Jump.Finance автоматически обновляют статус смен. Отчёт агента и закрывающие документы направляются в ЭДО (Контур.Диадок).
    </div>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
