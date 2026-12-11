import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { calculateDepositInvoiceBreakdown } from "@/lib/domain/finance";
import {
  getPlatformBankRequisites,
  getPlatformSignatureAssets,
  renderTbankInvoiceHeaderHtml,
} from "@/lib/domain/platform-requisites";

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

export async function GET(
  _req: Request,
  { params }: { params: { id: string } },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (user.role !== "HR") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const invoice = await prisma.hotelDepositInvoice.findFirst({
    where: { id: params.id, orgId: ctx.org.id },
  });
  if (!invoice) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const dateRu = invoice.createdAt.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });

  const payerName = ctx.org.legalName || ctx.org.name;
  const payerDetails = [
    payerName,
    ctx.org.inn ? `ИНН ${ctx.org.inn}` : null,
    ctx.org.kpp ? `КПП ${ctx.org.kpp}` : null,
    ctx.org.address || null,
  ]
    .filter(Boolean)
    .join(", ");

  const breakdown = calculateDepositInvoiceBreakdown(invoice.amountRub);
  const purposeText = `Пополнение кошелька по счёту № ${invoice.invoiceNumber} от ${dateRu} по агентской оферте (транзит ${fmtMoney(breakdown.workerPayoutAmount)} руб. без НДС; вознаграждение ${fmtMoney(breakdown.commissionAmount)} руб., в т.ч. НДС ${breakdown.commissionVatPct}% — ${fmtMoney(breakdown.commissionVatAmount)} руб.).`;
  const bankReq = getPlatformBankRequisites();
  const { signatureDataUri, fioDataUri } = getPlatformSignatureAssets();
  const tbankHeaderHtml = await renderTbankInvoiceHeaderHtml({
    req: bankReq,
    amountRub: invoice.amountRub,
    purpose: purposeText,
    payerInn: ctx.org.inn,
  });

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Счёт на оплату № ${escHtml(invoice.invoiceNumber)} от ${escHtml(dateRu)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 28px; background: #fff; font-size: 13px; line-height: 1.45; }
    .wrap { max-width: 820px; margin: 0 auto; }
    .hint { font-size: 11px; color: #555; margin-bottom: 12px; }
    h1 { margin: 0 0 14px 0; font-size: 19px; font-weight: 700; padding-bottom: 10px; border-bottom: 2px solid #111; }
    .meta { margin-bottom: 16px; }
    .meta-row { display: flex; gap: 12px; margin-bottom: 6px; }
    .meta-k { width: 155px; color: #555; flex-shrink: 0; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 10px; }
    table.items th, table.items td { border: 1px solid #111; padding: 8px 9px; text-align: left; }
    table.items th { background: #f4f4f5; font-size: 11px; font-weight: 600; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals { margin-top: 14px; margin-left: auto; width: 320px; font-size: 13px; }
    .totals div { display: flex; justify-content: space-between; padding: 3px 0; }
    .totals .grand { border-top: 2px solid #111; margin-top: 6px; padding-top: 7px; font-weight: 700; font-size: 15px; }
    .sign { margin-top: 34px; padding-top: 16px; border-top: 1px solid #d4d4d8; display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; }
    .sign-line { position: relative; border-bottom: 1px solid #111; width: 150px; display: inline-block; margin: 0 10px; height: 22px; vertical-align: bottom; }
    .sign-fio-line { position: relative; border-bottom: 1px solid #111; width: 165px; display: inline-block; margin-left: 6px; height: 22px; vertical-align: bottom; }
    .sign-sig-img { position: absolute; bottom: -6px; left: 50%; transform: translateX(-50%); height: 46px; width: auto; mix-blend-mode: multiply; }
    .sign-fio-img { position: absolute; bottom: 1px; left: 50%; transform: translateX(-50%); height: 22px; max-width: 155px; width: auto; mix-blend-mode: multiply; }
    .note { margin-top: 20px; padding: 12px 14px; background: #f4f4f5; border-radius: 8px; font-size: 11.5px; color: #333; }
    .actions { margin-bottom: 16px; display: flex; gap: 10px; }
    .btn { background: #111; color: #fff; border: 0; border-radius: 999px; padding: 9px 18px; font-size: 13px; cursor: pointer; }
    @media print { .actions { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="actions">
      <button class="btn" onclick="window.print()">Распечатать / Сохранить в PDF</button>
    </div>

    <div class="hint">
      Внимание! Оплата данного счёта означает согласие с условиями оферты. Для автоматического зачисления укажите номер счёта <b>${escHtml(invoice.invoiceNumber)}</b> в назначении платежа или отсканируйте QR-код в приложении банка.
    </div>

    ${tbankHeaderHtml}

    <h1>Счёт на оплату № ${escHtml(invoice.invoiceNumber)} от ${escHtml(dateRu)}</h1>

    <div class="meta">
      <div class="meta-row">
        <div class="meta-k">Поставщик (Исполнитель):</div>
        <div><b>${escHtml(bankReq.shortName)}</b>, ИНН ${escHtml(bankReq.inn)}, ОГРНИП ${escHtml(bankReq.ogrnip)}</div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Покупатель (Заказчик):</div>
        <div><b>${escHtml(payerDetails)}</b></div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Основание:</div>
        <div>Агентская оферта (пополнение кошелька на расчёты с самозанятыми)</div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th style="width:32px;">№</th>
          <th>Товары (работы, услуги)</th>
          <th class="num" style="width:62px;">Кол-во</th>
          <th style="width:46px;">Ед.</th>
          <th class="num" style="width:110px;">Цена</th>
          <th class="num" style="width:115px;">Сумма</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>Транзитные средства на выплаты самозанятым исполнителям по агентской оферте (счёт № ${escHtml(invoice.invoiceNumber)} от ${escHtml(dateRu)}). Без НДС.</td>
          <td class="num">1</td>
          <td>усл.</td>
          <td class="num">${fmtMoney(breakdown.workerPayoutAmount)}</td>
          <td class="num"><b>${fmtMoney(breakdown.workerPayoutAmount)}</b></td>
        </tr>
        <tr>
          <td>2</td>
          <td>Агентское вознаграждение (10% по оферте), в т.ч. НДС ${breakdown.commissionVatPct}% (${fmtMoney(breakdown.commissionVatAmount)} руб.).</td>
          <td class="num">1</td>
          <td>усл.</td>
          <td class="num">${fmtMoney(breakdown.commissionAmount)}</td>
          <td class="num"><b>${fmtMoney(breakdown.commissionAmount)}</b></td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div><span>Итого:</span><b>${fmtMoney(invoice.amountRub)} ₽</b></div>
      <div><span>В том числе НДС (${breakdown.commissionVatPct}% с комиссии):</span><b>${fmtMoney(breakdown.commissionVatAmount)} ₽</b></div>
      <div class="grand"><span>Всего к оплате:</span><span>${fmtMoney(invoice.amountRub)} ₽</span></div>
    </div>

    <div style="margin-top:14px;font-size:12px;">
      Всего наименований 2, на сумму <b>${fmtMoney(invoice.amountRub)} руб.</b> (в т.ч. НДС ${breakdown.commissionVatPct}% — ${fmtMoney(breakdown.commissionVatAmount)} руб.)
    </div>

    <div class="sign">
      <div style="display:flex;align-items:flex-end;gap:4px;">
        <b>Индивидуальный предприниматель</b>
        <span class="sign-line">${signatureDataUri ? `<img src="${signatureDataUri}" alt="Подпись" class="sign-sig-img" />` : ""}</span>
        <span>/</span>
        <span class="sign-fio-line">${fioDataUri ? `<img src="${fioDataUri}" alt="${escHtml(bankReq.signerName)}" class="sign-fio-img" />` : escHtml(bankReq.signerName)}</span>
        <span>/</span>
      </div>
    </div>

    <div class="note">
      <b>Автоматическое зачисление (1–5 мин):</b> после проведения оплаты <b>${fmtMoney(invoice.amountRub)} ₽</b> по счёту <b>${escHtml(invoice.invoiceNumber)}</b> на р/с ${escHtml(bankReq.accountNumber)} (${escHtml(bankReq.bankName)}) выписка проверяется каждую минуту — на кошелёк отеля автоматически зачисляется <b>${fmtMoney(breakdown.workerPayoutAmount)} ₽</b> (агентское вознаграждение 10% — ${fmtMoney(breakdown.commissionAmount)} ₽, в т.ч. НДС ${breakdown.commissionVatPct}% — ${fmtMoney(breakdown.commissionVatAmount)} ₽, удерживается при пополнении).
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
