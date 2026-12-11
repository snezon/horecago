import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { calculateDepositInvoiceBreakdown } from "@/lib/domain/finance";
import {
  getPlatformBankRequisites,
  getPlatformSignatureAssets,
} from "@/lib/domain/platform-requisites";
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

const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

function fmtDateQuotedRu(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 3_600_000);
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const month = MONTHS_GENITIVE[msk.getUTCMonth()] ?? "";
  const yyyy = msk.getUTCFullYear();
  return `«${dd}» ${month} ${yyyy} г.`;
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
  const updDateQuoted = fmtDateQuotedRu(updDate);
  const invoiceDateRu = fmtDateRu(invoice.createdAt);

  const bankReq = getPlatformBankRequisites();
  const breakdown = calculateDepositInvoiceBreakdown(invoice.amountRub);

  const buyerName = ctx.org.legalName || ctx.org.name;
  const buyerInn = ctx.org.inn || "";
  const buyerKpp = ctx.org.kpp || "";
  const buyerInnKpp = [buyerInn || "—", buyerKpp].filter(Boolean).join(" / ");
  const buyerComposerLine = `${buyerName}${buyerInn ? `, ИНН/КПП ${buyerInn}/${buyerKpp}` : ""}`;
  const sellerComposerLine = `${bankReq.legalName}, ИНН/КПП ${bankReq.inn}/`;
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
        ogrnip: bankReq.ogrnip,
        ogrnipDate: bankReq.ogrnipDate,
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

  const { signatureDataUri, fioDataUri } = getPlatformSignatureAssets();

  const sigImgHtml = signatureDataUri
    ? `<img src="${signatureDataUri}" alt="Подпись" class="facsimile-sig" />`
    : "";
  const fioImgHtml = fioDataUri
    ? `<img src="${fioDataUri}" alt="${escHtml(bankReq.signerName)}" class="facsimile-fio" />`
    : `<span class="facsimile-fio-text">${escHtml(bankReq.signerName)}</span>`;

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
    @page { size: A4 landscape; margin: 9mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 18px; background: #fff; font-size: 10.5px; line-height: 1.3; }
    .wrap { max-width: 1120px; margin: 0 auto; }
    .actions { margin-bottom: 12px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .btn { background: #111; color: #fff; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .btn-sec { background: #f4f4f5; color: #111; border: 1px solid #d4d4d8; }
    .toggle-lbl { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #333; cursor: pointer; user-select: none; margin-left: 6px; }

    .upd-top { display: flex; border-bottom: 2px solid #111; padding-bottom: 7px; margin-bottom: 7px; gap: 12px; }
    .upd-status-col { width: 170px; flex-shrink: 0; border-right: 2px solid #111; padding-right: 10px; }
    .upd-title { font-weight: 700; font-size: 11px; text-transform: uppercase; margin-bottom: 5px; }
    .status-row { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
    .status-box { border: 2px solid #111; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; }
    .status-legend { font-size: 8.5px; color: #444; line-height: 1.25; }
    .sf-col { flex: 1; }
    .sf-header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 5px; }
    .sf-num { font-size: 13.5px; font-weight: 700; }
    .sf-form-note { font-size: 8px; color: #555; text-align: right; max-width: 280px; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; font-size: 10px; }
    .meta-row { display: flex; gap: 6px; border-bottom: 1px solid #e4e4e7; padding: 1.5px 0; }
    .meta-k { color: #555; white-space: nowrap; }
    .meta-v { font-weight: 500; }
    .meta-full { grid-column: 1 / -1; }

    table.items { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 9.5px; }
    table.items th, table.items td { border: 1px solid #111; padding: 4px 5px; vertical-align: top; }
    table.items th { background: #f4f4f5; text-align: center; font-weight: 600; font-size: 9px; }
    table.items .colnum td { text-align: center; font-size: 8.5px; color: #555; background: #fafafa; padding: 2px 4px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .ctr { text-align: center; }
    .total-row td { font-weight: 700; background: #fafafa; }

    /* Классический нижний блок УПД по Постановлению № 1137 */
    .upd-sign-top {
      display: grid;
      grid-template-columns: 92px 1fr 1fr;
      gap: 10px 16px;
      margin-top: 10px;
      padding-bottom: 10px;
      border-bottom: 2px solid #111;
      align-items: end;
      font-size: 9.5px;
    }
    .doc-sheets {
      border-right: 2px solid #111;
      padding-right: 8px;
      align-self: stretch;
      display: flex;
      align-items: center;
      font-size: 9.5px;
      line-height: 1.3;
    }
    .sign-pair-stack { display: flex; flex-direction: column; gap: 14px; }
    .sign-pair-row { display: grid; grid-template-columns: 145px 100px 1fr; gap: 8px; align-items: end; }
    .sign-role-lbl { font-size: 9.5px; line-height: 1.2; padding-bottom: 10px; }
    .line-cell { position: relative; text-align: center; }
    .line-bar { border-bottom: 1px solid #111; min-height: 24px; display: flex; align-items: flex-end; justify-content: center; padding-bottom: 2px; position: relative; font-size: 9.5px; }
    .line-cap { font-size: 8px; color: #444; margin-top: 1px; }

    .facsimile-sig {
      position: absolute;
      bottom: -5px;
      left: 50%;
      transform: translateX(-50%);
      height: 38px;
      width: auto;
      pointer-events: none;
      mix-blend-mode: multiply;
    }
    .facsimile-fio {
      position: absolute;
      bottom: 1px;
      left: 50%;
      transform: translateX(-50%);
      height: 18px;
      max-width: 120px;
      width: auto;
      pointer-events: none;
      mix-blend-mode: multiply;
    }
    .facsimile-fio-text { font-weight: 500; font-size: 9.5px; }
    .fio-fallback { display: none; font-size: 9.5px; font-weight: 500; }
    body.no-facsimile .facsimile-sig,
    body.no-facsimile .facsimile-fio { display: none; }
    body.no-facsimile .fio-fallback { display: inline; }

    .upd-mid-rows { margin-top: 8px; font-size: 9.5px; display: flex; flex-direction: column; gap: 6px; }
    .upd-mid-row { display: grid; grid-template-columns: 225px 1fr 24px; gap: 8px; align-items: end; }
    .mid-lbl { font-weight: 600; font-size: 9.5px; padding-bottom: 10px; }
    .mid-val-wrap { text-align: center; }
    .mid-val { border-bottom: 1px solid #111; text-align: left; padding: 1px 4px 2px 4px; min-height: 16px; font-size: 9.5px; }
    .mid-code { text-align: right; font-size: 9px; color: #333; padding-bottom: 10px; }

    .upd-bottom-split {
      display: grid;
      grid-template-columns: 1fr 1fr;
      margin-top: 10px;
      font-size: 9.5px;
    }
    .upd-bottom-col { display: flex; flex-direction: column; gap: 8px; }
    .upd-bottom-col.left { padding-right: 12px; border-right: 2px solid #111; }
    .upd-bottom-col.right { padding-left: 12px; }
    .b-heading { font-weight: 700; font-size: 9.5px; margin-bottom: 2px; }
    .b-triple { display: grid; grid-template-columns: 1.15fr 0.85fr 1fr 22px; gap: 8px; align-items: end; }
    .b-date-row { display: grid; grid-template-columns: 170px 1fr 22px; gap: 8px; align-items: end; }
    .b-single { display: grid; grid-template-columns: 1fr 22px; gap: 8px; align-items: end; }
    .b-mp { text-align: right; font-size: 9px; font-weight: 600; padding-right: 28px; margin-top: 2px; }

    .note { margin-top: 10px; padding: 7px 10px; background: #f4f4f5; border-radius: 6px; font-size: 9px; color: #333; }
    @media print { .actions { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="actions">
      <button class="btn" onclick="window.print()">Распечатать / Сохранить в PDF</button>
      <a class="btn btn-sec" href="/api/hr/deposit-invoice/${escHtml(invoice.id)}/upd?format=xml">Скачать XML для Диадок / ЭДО (5.03)</a>
      <label class="toggle-lbl">
        <input type="checkbox" checked onchange="document.body.classList.toggle('no-facsimile', !this.checked)" />
        Подпись и рукописное ФИО (факсимиле)
      </label>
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
            <span class="meta-v">${escHtml(bankReq.inn)} / —</span>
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
          <th style="width:26px;">№ п/п</th>
          <th>Наименование товара (описание выполненных работ, оказанных услуг)</th>
          <th style="width:40px;">Код вида товара</th>
          <th style="width:42px;">Код ОКЕИ</th>
          <th style="width:48px;">Ед. изм.</th>
          <th style="width:48px;">Кол-во</th>
          <th style="width:82px;">Цена (тариф) без НДС</th>
          <th style="width:88px;">Стоимость без НДС</th>
          <th style="width:48px;">Акциз</th>
          <th style="width:52px;">Ставка НДС</th>
          <th style="width:76px;">Сумма НДС</th>
          <th style="width:90px;">Стоимость с НДС</th>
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

    <!-- Блок подписей счёта-фактуры (Постановление № 1137) -->
    <div class="upd-sign-top">
      <div class="doc-sheets">Документ составлен на 1 листе</div>

      <div class="sign-pair-stack">
        <div class="sign-pair-row">
          <div class="sign-role-lbl">Руководитель организации или иное уполномоченное лицо</div>
          <div class="line-cell">
            <div class="line-bar"></div>
            <div class="line-cap">(подпись)</div>
          </div>
          <div class="line-cell">
            <div class="line-bar"></div>
            <div class="line-cap">(Ф.И.О.)</div>
          </div>
        </div>

        <div class="sign-pair-row">
          <div class="sign-role-lbl">Индивидуальный предприниматель или иное уполномоченное лицо</div>
          <div class="line-cell">
            <div class="line-bar">${sigImgHtml}</div>
            <div class="line-cap">(подпись)</div>
          </div>
          <div class="line-cell">
            <div class="line-bar">${fioImgHtml}<span class="fio-fallback">${escHtml(bankReq.signerName)}</span></div>
            <div class="line-cap">(Ф.И.О.)</div>
          </div>
        </div>
      </div>

      <div class="sign-pair-stack">
        <div class="sign-pair-row">
          <div class="sign-role-lbl">Главный бухгалтер или иное уполномоченное лицо</div>
          <div class="line-cell">
            <div class="line-bar"></div>
            <div class="line-cap">(подпись)</div>
          </div>
          <div class="line-cell">
            <div class="line-bar"></div>
            <div class="line-cap">(Ф.И.О.)</div>
          </div>
        </div>

        <div class="line-cell">
          <div class="line-bar"><b>${escHtml(bankReq.ogrnip)} от ${escHtml(bankReq.ogrnipDate)}</b></div>
          <div class="line-cap">Основной государственный регистрационный номер индивидуального предпринимателя (ОГРНИП) и дата его присвоения</div>
        </div>
      </div>
    </div>

    <!-- Строки (10) и (11) -->
    <div class="upd-mid-rows">
      <div class="upd-mid-row">
        <div class="mid-lbl">Основание передачи (сдачи)/получения (приемки)</div>
        <div class="mid-val-wrap">
          <div class="mid-val">Агентская оферта Horeca.tech; Счёт № ${escHtml(invoice.invoiceNumber)} от ${escHtml(invoiceDateRu)}</div>
          <div class="line-cap">(договор; доверенность и др.)</div>
        </div>
        <div class="mid-code">(10)</div>
      </div>

      <div class="upd-mid-row">
        <div class="mid-lbl">Данные о транспортировке и грузе</div>
        <div class="mid-val-wrap">
          <div class="mid-val">—</div>
          <div class="line-cap">(транспортная накладная, поручение экспедитору, экспедиторская / складская расписка и др.)</div>
        </div>
        <div class="mid-code">(11)</div>
      </div>
    </div>

    <!-- Строки (12)-(16) продавец / (17)-(21) покупатель -->
    <div class="upd-bottom-split">
      <div class="upd-bottom-col left">
        <div>
          <div class="b-heading">Товар (груз) передал/услуги, результаты работ, права сдал</div>
          <div class="b-triple">
            <div class="line-cell">
              <div class="line-bar">Индивидуальный предприниматель</div>
              <div class="line-cap">(должность)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar">${sigImgHtml}</div>
              <div class="line-cap">(подпись)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar">${fioImgHtml}<span class="fio-fallback">${escHtml(bankReq.signerName)}</span></div>
              <div class="line-cap">(Ф.И.О.)</div>
            </div>
            <div class="mid-code">(12)</div>
          </div>
        </div>

        <div class="b-date-row">
          <div class="b-heading" style="padding-bottom:3px;">Дата отгрузки, передачи (сдачи)</div>
          <div class="mid-val">${escHtml(updDateQuoted)}</div>
          <div class="mid-code" style="padding-bottom:2px;">(13)</div>
        </div>

        <div>
          <div class="b-heading">Иные сведения об отгрузке, передаче</div>
          <div class="b-single">
            <div class="line-cell">
              <div class="mid-val">—</div>
              <div class="line-cap">(ссылки на неотъемлемые приложения, сопутствующие документы, иные документы и т.п.)</div>
            </div>
            <div class="mid-code">(14)</div>
          </div>
        </div>

        <div>
          <div class="b-heading">Ответственный за правильность оформления факта хозяйственной жизни</div>
          <div class="b-triple">
            <div class="line-cell">
              <div class="line-bar">Индивидуальный предприниматель</div>
              <div class="line-cap">(должность)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar">${sigImgHtml}</div>
              <div class="line-cap">(подпись)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar">${fioImgHtml}<span class="fio-fallback">${escHtml(bankReq.signerName)}</span></div>
              <div class="line-cap">(Ф.И.О.)</div>
            </div>
            <div class="mid-code">(15)</div>
          </div>
        </div>

        <div>
          <div class="b-heading">Наименование экономического субъекта-составителя документа (в т.ч. комиссионера/агента)</div>
          <div class="b-single">
            <div class="line-cell">
              <div class="mid-val">${escHtml(sellerComposerLine)}</div>
              <div class="line-cap">(может не заполняться при проставлении печати в М.П., может быть указан ИНН/КПП)</div>
            </div>
            <div class="mid-code">(16)</div>
          </div>
          <div class="b-mp">М.П.</div>
        </div>
      </div>

      <div class="upd-bottom-col right">
        <div>
          <div class="b-heading">Товар (груз) получил/услуги, результаты работ, права принял</div>
          <div class="b-triple">
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(должность)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(подпись)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(Ф.И.О.)</div>
            </div>
            <div class="mid-code">(17)</div>
          </div>
        </div>

        <div class="b-date-row">
          <div class="b-heading" style="padding-bottom:3px;">Дата получения (приёмки)</div>
          <div class="mid-val">« &nbsp;&nbsp;&nbsp;&nbsp; » ___________________ 20__ г.</div>
          <div class="mid-code" style="padding-bottom:2px;">(18)</div>
        </div>

        <div>
          <div class="b-heading">Иные сведения о получении, приемке</div>
          <div class="b-single">
            <div class="line-cell">
              <div class="mid-val"></div>
              <div class="line-cap">(ссылки на неотъемлемые приложения, сопутствующие документы, иные документы и т.п.)</div>
            </div>
            <div class="mid-code">(19)</div>
          </div>
        </div>

        <div>
          <div class="b-heading">Ответственный за правильность оформления факта хозяйственной жизни</div>
          <div class="b-triple">
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(должность)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(подпись)</div>
            </div>
            <div class="line-cell">
              <div class="line-bar"></div>
              <div class="line-cap">(Ф.И.О.)</div>
            </div>
            <div class="mid-code">(20)</div>
          </div>
        </div>

        <div>
          <div class="b-heading">Наименование экономического субъекта-составителя документа</div>
          <div class="b-single">
            <div class="line-cell">
              <div class="mid-val">${escHtml(buyerComposerLine)}</div>
              <div class="line-cap">(может не заполняться при проставлении печати в М.П., может быть указан ИНН/КПП)</div>
            </div>
            <div class="mid-code">(21)</div>
          </div>
          <div class="b-mp">М.П.</div>
        </div>
      </div>
    </div>

    <div class="note">
      <b>Справка к расчёту по счёту № ${escHtml(invoice.invoiceNumber)}:</b> общая сумма пополнения — <b>${fmtMoney(invoice.amountRub)} ₽</b>. Из них <b>${fmtMoney(breakdown.workerPayoutAmount)} ₽</b> (90%, без НДС) — транзитные средства принципала на расчёты с самозанятыми исполнителями; <b>${fmtMoney(breakdown.commissionAmount)} ₽</b> (10%, в т.ч. НДС ${breakdown.commissionVatPct}% — ${fmtMoney(breakdown.commissionVatAmount)} ₽) — агентское вознаграждение, закрываемое настоящим УПД.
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
