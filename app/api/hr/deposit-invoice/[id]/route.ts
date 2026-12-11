import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import {
  getPlatformBankRequisites,
  renderBankRequisitesTableHtml,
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

  const purposeText = `Авансовое пополнение депозитного баланса по счёту № ${invoice.invoiceNumber} от ${dateRu} по агентской оферте Horeca.tech (расчёты с внешними исполнителями НПД). Без НДС.`;
  const bankReq = getPlatformBankRequisites();
  const bankTableHtml = renderBankRequisitesTableHtml(bankReq);

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Счёт на пополнение депозита № ${escHtml(invoice.invoiceNumber)} — Horeca.tech</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 32px; background: #fff; font-size: 13px; line-height: 1.45; }
    .wrap { max-width: 820px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 20px; font-weight: 700; }
    .brand { font-weight: 700; font-size: 16px; }
    .brand span { color: #4F46E5; }
    .meta { margin-bottom: 18px; }
    .meta-row { display: flex; gap: 12px; margin-bottom: 6px; }
    .meta-k { width: 140px; color: #555; flex-shrink: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #d4d4d8; padding: 9px 10px; text-align: left; }
    th { background: #f4f4f5; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals { margin-top: 16px; margin-left: auto; width: 340px; }
    .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
    .totals .grand { border-top: 2px solid #111; margin-top: 6px; padding-top: 8px; font-weight: 700; font-size: 15px; }
    .note { margin-top: 20px; padding: 14px 16px; background: #f4f4f5; border-radius: 10px; font-size: 12px; color: #222; }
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
        <h1>Счёт на пополнение депозита № ${escHtml(invoice.invoiceNumber)} от ${escHtml(dateRu)}</h1>
        <div style="color:#555;margin-top:4px;">Для автоматических выплат внешним исполнителям (НПД · Jump.Finance)</div>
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
        <div>Агентский договор-оферта Horeca.tech (комиссия агента 10% включена в стоимость смен)</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:36px;">№</th>
          <th>Назначение платежа</th>
          <th class="num">Сумма, ₽</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>${escHtml(purposeText)}</td>
          <td class="num"><b>${fmtMoney(invoice.amountRub)}</b></td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div><span>НДС:</span><b>Без НДС</b></div>
      <div class="grand"><span>Итого к оплате с р/с:</span><span>${fmtMoney(invoice.amountRub)} ₽</span></div>
    </div>

    <div class="note">
      <b>Важно для автоматического зачисления:</b> обязательно укажите номер счёта <b>${escHtml(invoice.invoiceNumber)}</b> в поле «Назначение платежа» банковского поручения. Как только Т-Банк подтвердит поступление по API, депозитный баланс отеля в Horeca.tech пополнится автоматически, а выплаты исполнителям после закрытия смен супервайзером будут уходить через Jump.Finance без задержек. Отчёт агента и закрывающие документы формируются по итогам периода в ЭДО (Контур.Диадок).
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
