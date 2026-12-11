import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { calculateDepositInvoiceBreakdown } from "@/lib/domain/finance";
import { getPlatformBankRequisites } from "@/lib/domain/platform-requisites";
import {
  commissionUpdNumber,
  generateCommissionUpdXml503,
} from "@/lib/domain/diadoc-upd";
import { safeDownloadFilename } from "@/lib/safe-redirect";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtMoney(n: number): string {
  return n.toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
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

export async function GET(
  req: Request,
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
  if (invoice.status !== "CREDITED") {
    return NextResponse.json(
      { error: "УПД формируется только после пополнения счёта по выписке банка." },
      { status: 409 },
    );
  }

  const updNumber = commissionUpdNumber(invoice.invoiceNumber);
  const updDate = invoice.creditedAt ?? invoice.createdAt;
  const updDateRu = fmtDateRu(updDate);
  const invoiceDateRu = fmtDateRu(invoice.createdAt);

  const bankReq = getPlatformBankRequisites();
  const breakdown = calculateDepositInvoiceBreakdown(invoice.amountRub);

  const buyerName = ctx.org.legalName || ctx.org.name;
  const buyerInn = ctx.org.inn || "";
  const buyerKpp = ctx.org.kpp || "";
  const buyerInnKpp = [buyerInn || "—", buyerKpp].filter(Boolean).join(" / ");
  const buyerAddress = ctx.org.address || "—";

  const { searchParams } = new URL(req.url);
  const format = (searchParams.get("format") ?? "html").toLowerCase();

  if (format === "xml") {
    const upd = generateCommissionUpdXml503({
      docNumber: updNumber,
      docDate: updDate,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.createdAt,
      paymentDocNumber: invoice.bankOperationId,
      paymentDocDate: updDate,
      seller: {
        legalName: bankReq.shortName,
        inn: bankReq.inn,
        edoId: process.env.PLATFORM_EDO_ID?.trim() || null,
      },
      buyer: {
        legalName: buyerName,
        inn: buyerInn || "0000000000",
        kpp: buyerKpp || null,
        edoId: ctx.org.edoId,
      },
      commissionWithoutVat: breakdown.commissionWithoutVat,
      vatRate: breakdown.commissionVatPct,
      vatAmount: breakdown.commissionVatAmount,
      commissionTotalWithVat: breakdown.commissionAmount,
    });

    const safeFilename = safeDownloadFilename(upd.filename, `upd_${invoice.invoiceNumber}.xml`);
    return new NextResponse(new Uint8Array(upd.buffer), {
      headers: {
        "Content-Type": "application/xml; charset=windows-1251",
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const serviceDesc = `Агентское вознаграждение (10%) по агентской оферте Horeca.tech по счёту № ${invoice.invoiceNumber} от ${invoiceDateRu} г.`;
  const prdLine = invoice.bankOperationId
    ? `№ ${invoice.bankOperationId} от ${updDateRu}`
    : `Счёт № ${invoice.invoiceNumber} от ${invoiceDateRu} (зачислено ${updDateRu})`;

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>УПД № ${escHtml(updNumber)} от ${escHtml(updDateRu)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 20px; background: #fff; font-size: 11px; line-height: 1.35; }
    .wrap { max-width: 1120px; margin: 0 auto; }
    .actions { margin-bottom: 14px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .btn { background: #111; color: #fff; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .btn-sec { background: #f4f4f5; color: #111; border: 1px solid #d4d4d8; }
    .upd-top { display: flex; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 8px; gap: 12px; }
    .upd-status-col { width: 175px; flex-shrink: 0; border-right: 2px solid #111; padding-right: 10px; }
    .upd-title { font-weight: 700; font-size: 11.5px; text-transform: uppercase; margin-bottom: 6px; }
    .status-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .status-box { border: 2px solid #111; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
    .status-legend { font-size: 9px; color: #444; line-height: 1.25; }
    .sf-col { flex: 1; }
    .sf-header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
    .sf-num { font-size: 14px; font-weight: 700; }
    .sf-form-note { font-size: 8.5px; color: #555; text-align: right; max-width: 280px; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 18px; font-size: 10.5px; }
    .meta-row { display: flex; gap: 6px; border-bottom: 1px solid #e4e4e7; padding: 2px 0; }
    .meta-k { color: #555; white-space: nowrap; }
    .meta-v { font-weight: 500; }
    .meta-full { grid-column: 1 / -1; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10px; }
    table.items th, table.items td { border: 1px solid #111; padding: 4px 5px; vertical-align: top; }
    table.items th { background: #f4f4f5; text-align: center; font-weight: 600; font-size: 9.5px; }
    table.items .colnum td { text-align: center; font-size: 9px; color: #555; background: #fafafa; padding: 2px 4px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .ctr { text-align: center; }
    .total-row td { font-weight: 700; background: #fafafa; }
    .bottom-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #111; }
    .sign-block { font-size: 10.5px; }
    .sign-block h3 { margin: 0 0 6px 0; font-size: 10.5px; font-weight: 700; }
    .sign-row { margin-top: 14px; display: flex; align-items: flex-end; gap: 8px; }
    .line { border-bottom: 1px solid #111; flex: 1; min-width: 90px; }
    .caption { font-size: 8.5px; color: #666; text-align: center; margin-top: 2px; }
    .note { margin-top: 12px; padding: 8px 10px; background: #f4f4f5; border-radius: 6px; font-size: 10px; color: #333; }
    @media print { .actions { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="actions">
      <button class="btn" onclick="window.print()">Распечатать / Сохранить в PDF</button>
      <a class="btn btn-sec" href="/api/hr/deposit-invoice/${escHtml(invoice.id)}/upd?format=xml">Скачать XML для Диадок / ЭДО (5.03)</a>
    </div>

    <div class="upd-top">
      <div class="upd-status-col">
        <div class="upd-title">Универсальный передаточный документ</div>
        <div class="status-row">
          <span>Статус:</span>
          <span class="status-box">1</span>
        </div>
        <div class="status-legend">
          1 — счёт-фактура и передаточный документ (акт)<br/>
          2 — передаточный документ (акт)
        </div>
      </div>

      <div class="sf-col">
        <div class="sf-header">
          <div class="sf-num">Счёт-фактура № ${escHtml(updNumber)} от ${escHtml(updDateRu)}</div>
          <div class="sf-form-note">Приложение № 1 к Постановлению Правительства РФ от 26.12.2011 № 1137 (в ред. Постановления № 1096)</div>
        </div>

        <div class="meta-grid">
          <div class="meta-row">
            <span class="meta-k">Продавец (2):</span>
            <span class="meta-v">${escHtml(bankReq.shortName)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-k">Покупатель (6):</span>
            <span class="meta-v">${escHtml(buyerName)}</span>
          </div>

          <div class="meta-row">
            <span class="meta-k">Адрес (2а):</span>
            <span class="meta-v">${escHtml(bankReq.address)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-k">Адрес (6а):</span>
            <span class="meta-v">${escHtml(buyerAddress)}</span>
          </div>

          <div class="meta-row">
            <span class="meta-k">ИНН/КПП продавца (2б):</span>
            <span class="meta-v">${escHtml(bankReq.inn)} / — (ОГРНИП ${escHtml(bankReq.ogrnip)})</span>
          </div>
          <div class="meta-row">
            <span class="meta-k">ИНН/КПП покупателя (6б):</span>
            <span class="meta-v">${escHtml(buyerInnKpp)}</span>
          </div>

          <div class="meta-row meta-full">
            <span class="meta-k">К платёжно-расчётному документу (5):</span>
            <span class="meta-v">${escHtml(prdLine)}</span>
          </div>
          <div class="meta-row meta-full">
            <span class="meta-k">Документ об отгрузке (5а):</span>
            <span class="meta-v">№ п/п 1 — УПД № ${escHtml(updNumber)} от ${escHtml(updDateRu)}</span>
          </div>
          <div class="meta-row meta-full">
            <span class="meta-k">Валюта: наименование, код (7):</span>
            <span class="meta-v">Российский рубль, 643</span>
          </div>
        </div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th style="width:28px;">№ п/п</th>
          <th>Наименование товара (описание выполненных работ, оказанных услуг)</th>
          <th style="width:42px;">Код вида товара</th>
          <th style="width:44px;">Код ОКЕИ</th>
          <th style="width:52px;">Ед. изм.</th>
          <th style="width:52px;">Кол-во</th>
          <th style="width:86px;">Цена (тариф) без НДС</th>
          <th style="width:94px;">Стоимость без НДС</th>
          <th style="width:52px;">Акциз</th>
          <th style="width:58px;">Ставка НДС</th>
          <th style="width:82px;">Сумма НДС</th>
          <th style="width:96px;">Стоимость с НДС</th>
        </tr>
      </thead>
      <tbody>
        <tr class="colnum">
          <td>1</td><td>1а</td><td>1б</td><td>2</td><td>2а</td><td>3</td><td>4</td><td>5</td><td>6</td><td>7</td><td>8</td><td>9</td>
        </tr>
        <tr>
          <td class="ctr">1</td>
          <td>${escHtml(serviceDesc)}</td>
          <td class="ctr">—</td>
          <td class="ctr">876</td>
          <td class="ctr">усл. ед.</td>
          <td class="num">1,00</td>
          <td class="num">${fmtMoney(breakdown.commissionWithoutVat)}</td>
          <td class="num">${fmtMoney(breakdown.commissionWithoutVat)}</td>
          <td class="ctr">без акциза</td>
          <td class="ctr">${breakdown.commissionVatPct}%</td>
          <td class="num">${fmtMoney(breakdown.commissionVatAmount)}</td>
          <td class="num">${fmtMoney(breakdown.commissionAmount)}</td>
        </tr>
        <tr class="total-row">
          <td colspan="7">Всего к оплате (9)</td>
          <td class="num">${fmtMoney(breakdown.commissionWithoutVat)}</td>
          <td class="ctr">X</td>
          <td class="ctr">X</td>
          <td class="num">${fmtMoney(breakdown.commissionVatAmount)}</td>
          <td class="num">${fmtMoney(breakdown.commissionAmount)}</td>
        </tr>
      </tbody>
    </table>

    <div class="bottom-grid">
      <div class="sign-block">
        <h3>Основание передачи (сдачи) / получения (приёмки) [8]:</h3>
        <div>Агентская оферта Horeca.tech; Счёт № ${escHtml(invoice.invoiceNumber)} от ${escHtml(invoiceDateRu)}</div>
        <div style="margin-top:6px;">Дата оказания услуг [11]: <b>${escHtml(updDateRu)}</b></div>
        <div class="sign-row">
          <span>Индивидуальный предприниматель</span>
          <span class="line"></span>
          <span>/ ${escHtml(bankReq.signerName)} /</span>
        </div>
        <div class="caption">(подпись, расшифровка подписи · ОГРНИП ${escHtml(bankReq.ogrnip)})</div>
      </div>

      <div class="sign-block">
        <h3>Услуги принял / претензий не имею [15]:</h3>
        <div>${escHtml(buyerName)}</div>
        <div style="margin-top:6px;">Дата получения (приёмки) [16]: <b>${escHtml(updDateRu)}</b></div>
        <div class="sign-row">
          <span>Уполномоченное лицо</span>
          <span class="line"></span>
          <span>/ ________________________ /</span>
        </div>
        <div class="caption">(должность, подпись, расшифровка подписи, М.П.)</div>
      </div>
    </div>

    <div class="note">
      <b>Справка к расчёту по счёту № ${escHtml(invoice.invoiceNumber)}:</b> общая сумма пополнения — <b>${fmtMoney(invoice.amountRub)} ₽</b>. Из них <b>${fmtMoney(breakdown.workerPayoutAmount)} ₽</b> (90%, без НДС) — транзитные средства принципала на расчёты с самозанятыми исполнителями (не являются выручкой агента и не включаются в налоговую базу по НДС); <b>${fmtMoney(breakdown.commissionAmount)} ₽</b> (10%, в т.ч. НДС ${breakdown.commissionVatPct}% — ${fmtMoney(breakdown.commissionVatAmount)} ₽) — агентское вознаграждение, закрываемое настоящим УПД.
    </div>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}
