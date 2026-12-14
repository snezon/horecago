import { NextResponse } from "next/server";
import { generateCommissionUpdXml503 } from "@/lib/domain/diadoc-upd";
import {
  getPlatformBankRequisites,
  getPlatformSignatureAssets,
} from "@/lib/domain/platform-requisites";
import {
  agencySettlementMonthLabel,
  parseAgencySettlementDetails,
} from "@/lib/domain/agency-settlements";
import type { AgencyTimesheetSummary } from "@/lib/domain/vms";
import { safeDownloadFilename } from "@/lib/safe-redirect";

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

function fmtDateRu(d: Date): string {
  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}

function fmtDateQuotedRu(d: Date): string {
  const msk = new Date(d.getTime() + 3 * 3_600_000);
  const months = [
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
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const mm = months[msk.getUTCMonth()] ?? "";
  const yyyy = msk.getUTCFullYear();
  return `«${dd}» ${mm} ${yyyy} г.`;
}

export interface AgencySettlementRecordLike {
  id: string;
  year: number;
  month: number;
  docNumber: string;
  updNumber: string;
  periodFrom: Date;
  periodTo: Date;
  shiftsCount: number;
  confirmedHours: number;
  grossAmountRub: number;
  commissionPct: number;
  commissionAmountRub: number;
  commissionWithoutVatRub: number;
  commissionVatPct: number;
  commissionVatRub: number;
  netPayoutRub: number;
  detailsJson: string;
  createdAt: Date;
}

export interface OrgDocPartyLike {
  name: string;
  legalName: string | null;
  inn: string | null;
  kpp: string | null;
  address: string | null;
  edoId: string | null;
}

/**
 * УПД на комиссию сервиса Horeca.tech (5%, в т.ч. НДС 5%) от ИП Иванова С.И. -> HR-агентству.
 * Поддерживает `format=xml` (ФНС 5.03 КНД 1115131 в Windows-1251 для Диадок) и `format=pdf` (печатная форма).
 */
export function buildAgencyCommissionUpdResponse(params: {
  settlement: AgencySettlementRecordLike;
  agencyOrg: OrgDocPartyLike;
  format?: string | null;
}): NextResponse {
  const { settlement, agencyOrg } = params;
  const format = (params.format ?? "html").toLowerCase();
  const bankReq = getPlatformBankRequisites();
  const monthLabel = agencySettlementMonthLabel(settlement.year, settlement.month);

  // Дата документа — последний день отчётного месяца (стандарт бухучёта РФ для ежемесячных услуг)
  const docDate = settlement.periodTo;
  const docDateRu = fmtDateRu(docDate);
  const docDateQuoted = fmtDateQuotedRu(docDate);

  const buyerName = agencyOrg.legalName || agencyOrg.name;
  const buyerInn = agencyOrg.inn || "";
  const buyerKpp = agencyOrg.kpp || "";
  const buyerInnKpp = [buyerInn || "—", buyerKpp].filter(Boolean).join(" / ");
  const buyerAddress = agencyOrg.address || "—";

  const serviceDesc = `Вознаграждение за услуги платформы Horeca.tech (${settlement.commissionPct}%) за ${monthLabel} по Отчёту № ${settlement.docNumber} от ${docDateRu} г.`;

  if (format === "xml") {
    const upd = generateCommissionUpdXml503({
      docNumber: settlement.updNumber,
      docDate,
      invoiceNumber: settlement.docNumber,
      invoiceDate: docDate,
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
        edoId: agencyOrg.edoId,
      },
      commissionWithoutVat: settlement.commissionWithoutVatRub,
      vatRate: settlement.commissionVatPct,
      vatAmount: settlement.commissionVatRub,
      commissionTotalWithVat: settlement.commissionAmountRub,
      serviceName: serviceDesc,
    });

    const safeFilename = safeDownloadFilename(upd.filename, `upd_${settlement.docNumber}.xml`);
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

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>УПД № ${escHtml(settlement.updNumber)} от ${escHtml(docDateRu)}</title>
  <style>
    @page { size: A4 landscape; margin: 9mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, -apple-system, BlinkMacSystemFont, "Inter", sans-serif; color: #111; margin: 0; padding: 18px; background: #fff; font-size: 9.5px; line-height: 1.3; }
    .toolbar { max-width: 1120px; margin: 0 auto 14px auto; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #f4f4f5; border-radius: 12px; font-size: 12px; }
    .toolbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn { display: inline-flex; align-items: center; gap: 6px; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #111; color: #fff; }
    .btn-secondary { background: #fff; color: #111; border: 1px solid #d4d4d8; }
    .sheet { max-width: 1120px; margin: 0 auto; }
    .upd-header { display: grid; grid-template-columns: 165px 1fr; gap: 10px; border-bottom: 1.5px solid #111; padding-bottom: 8px; margin-bottom: 8px; }
    .upd-left { border-right: 1.5px solid #111; padding-right: 8px; }
    .upd-title { font-size: 10.5px; font-weight: 700; line-height: 1.2; margin-bottom: 6px; }
    .status-row { display: flex; align-items: center; gap: 6px; margin-bottom: 5px; }
    .status-box { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: 1.5px solid #111; font-size: 12px; font-weight: 700; }
    .status-legend { font-size: 8px; color: #333; line-height: 1.25; }
    .sf-title { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; border-bottom: 1px solid #111; padding-bottom: 5px; margin-bottom: 6px; }
    .sf-title h1 { margin: 0; font-size: 13px; font-weight: 700; }
    .sf-app { font-size: 7.5px; color: #444; text-align: right; line-height: 1.2; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; }
    .meta-line { display: flex; gap: 6px; padding: 1.5px 0; border-bottom: 0.5px solid #d4d4d8; }
    .meta-k { color: #444; flex-shrink: 0; width: 150px; }
    .meta-v { font-weight: 600; word-break: break-word; }
    .meta-code { margin-left: auto; color: #666; font-size: 8px; flex-shrink: 0; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 8px; }
    table.items th, table.items td { border: 1px solid #111; padding: 4px 5px; vertical-align: middle; }
    table.items th { background: #f4f4f5; font-size: 8px; font-weight: 700; text-align: center; line-height: 1.2; }
    table.items tr.col-nums td { text-align: center; font-size: 7.5px; color: #555; padding: 2px 4px; background: #fafafa; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .center { text-align: center; }
    .total-row td { font-weight: 700; background: #f8f8fa; }
    .mid-sign { display: grid; grid-template-columns: 165px 1fr; gap: 10px; margin-top: 8px; padding-bottom: 8px; border-bottom: 1.5px solid #111; }
    .mid-sign-left { border-right: 1.5px solid #111; padding-right: 8px; font-size: 8.5px; color: #333; }
    .sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 20px; }
    .sign-box { display: flex; align-items: flex-end; gap: 6px; min-height: 36px; }
    .sign-label { font-size: 8.5px; color: #333; line-height: 1.2; width: 145px; flex-shrink: 0; }
    .sig-slot { position: relative; border-bottom: 1px solid #111; height: 26px; flex: 1; min-width: 90px; }
    .fio-slot { position: relative; border-bottom: 1px solid #111; height: 26px; width: 130px; flex-shrink: 0; text-align: center; }
    .facsimile-sig { position: absolute; bottom: -4px; left: 50%; transform: translateX(-50%); height: 42px; width: auto; mix-blend-mode: multiply; pointer-events: none; }
    .facsimile-fio { position: absolute; bottom: 1px; left: 50%; transform: translateX(-50%); height: 20px; max-width: 125px; width: auto; mix-blend-mode: multiply; pointer-events: none; }
    .facsimile-fio-text { position: absolute; bottom: 2px; left: 0; right: 0; font-size: 9px; font-weight: 600; }
    .sub-caption { font-size: 7px; color: #666; text-align: center; margin-top: 1px; }
    .transfer-section { margin-top: 8px; display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .transfer-col { border: 1px solid #d4d4d8; border-radius: 4px; padding: 8px 10px; }
    .t-row { display: flex; gap: 6px; padding: 2px 0; font-size: 8.5px; }
    .t-k { color: #555; flex-shrink: 0; }
    .t-v { font-weight: 600; }
    .footer-note { margin-top: 10px; padding: 8px 10px; background: #f4f4f5; border-radius: 6px; font-size: 8.5px; color: #333; }
    @media print { .toolbar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><b>УПД № ${escHtml(settlement.updNumber)}</b> от ${escHtml(docDateRu)} · Комиссия сервиса Horeca.tech (${settlement.commissionPct}%) за ${escHtml(monthLabel)}</div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Распечатать / Сохранить PDF</button>
      <a class="btn btn-secondary" href="?format=xml">Скачать XML (ФНС 5.03 / Диадок)</a>
    </div>
  </div>

  <div class="sheet">
    <div class="upd-header">
      <div class="upd-left">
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

      <div>
        <div class="sf-title">
          <h1>Счёт-фактура № ${escHtml(settlement.updNumber)} от ${escHtml(docDateQuoted)}</h1>
          <div class="sf-app">
            Приложение № 1 к постановлению Правительства РФ от 26.12.2011 № 1137<br/>
            (формат ФНС 5.03, КНД 1115131)
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-line"><span class="meta-k">Продавец:</span><span class="meta-v">${escHtml(bankReq.shortName)}</span><span class="meta-code">(2)</span></div>
          <div class="meta-line"><span class="meta-k">Покупатель:</span><span class="meta-v">${escHtml(buyerName)}</span><span class="meta-code">(6)</span></div>
          <div class="meta-line"><span class="meta-k">Адрес продавца:</span><span class="meta-v">${escHtml(bankReq.address)}</span><span class="meta-code">(2а)</span></div>
          <div class="meta-line"><span class="meta-k">Адрес покупателя:</span><span class="meta-v">${escHtml(buyerAddress)}</span><span class="meta-code">(6а)</span></div>
          <div class="meta-line"><span class="meta-k">ИНН/КПП продавца:</span><span class="meta-v">${escHtml(bankReq.inn)} / —</span><span class="meta-code">(2б)</span></div>
          <div class="meta-line"><span class="meta-k">ИНН/КПП покупателя:</span><span class="meta-v">${escHtml(buyerInnKpp)}</span><span class="meta-code">(6б)</span></div>
          <div class="meta-line"><span class="meta-k">Основание:</span><span class="meta-v">Отчёт агента № ${escHtml(settlement.docNumber)} от ${escHtml(docDateRu)}</span><span class="meta-code">(5а)</span></div>
          <div class="meta-line"><span class="meta-k">Валюта:</span><span class="meta-v">Российский рубль, 643</span><span class="meta-code">(7)</span></div>
        </div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th style="width:24px;">№ п/п</th>
          <th>Наименование товара (описание выполненных работ, оказанных услуг)</th>
          <th style="width:42px;">Код вида</th>
          <th style="width:38px;">Код ОКЕИ</th>
          <th style="width:48px;">Ед. изм.</th>
          <th style="width:42px;">Кол-во</th>
          <th style="width:76px;">Цена без НДС</th>
          <th style="width:84px;">Стоимость без НДС</th>
          <th style="width:42px;">Акциз</th>
          <th style="width:48px;">Ставка НДС</th>
          <th style="width:72px;">Сумма НДС</th>
          <th style="width:86px;">Стоимость с НДС</th>
        </tr>
      </thead>
      <tbody>
        <tr class="col-nums">
          <td>1</td><td>1а</td><td>1б</td><td>2</td><td>2а</td><td>3</td><td>4</td><td>5</td><td>6</td><td>7</td><td>8</td><td>9</td>
        </tr>
        <tr>
          <td class="center">1</td>
          <td>${escHtml(serviceDesc)}</td>
          <td class="center">—</td>
          <td class="center">876</td>
          <td class="center">усл. ед.</td>
          <td class="num">1,00</td>
          <td class="num">${fmtMoney(settlement.commissionWithoutVatRub)}</td>
          <td class="num">${fmtMoney(settlement.commissionWithoutVatRub)}</td>
          <td class="center">без акциза</td>
          <td class="center">${settlement.commissionVatPct}%</td>
          <td class="num">${fmtMoney(settlement.commissionVatRub)}</td>
          <td class="num"><b>${fmtMoney(settlement.commissionAmountRub)}</b></td>
        </tr>
        <tr class="total-row">
          <td colspan="7" style="text-align:right;">Всего к оплате (9):</td>
          <td class="num">${fmtMoney(settlement.commissionWithoutVatRub)}</td>
          <td class="center">X</td>
          <td class="center">X</td>
          <td class="num">${fmtMoney(settlement.commissionVatRub)}</td>
          <td class="num">${fmtMoney(settlement.commissionAmountRub)}</td>
        </tr>
      </tbody>
    </table>

    <div class="mid-sign">
      <div class="mid-sign-left">Документ составлен на 1 листе</div>
      <div class="sign-grid">
        <div>
          <div class="sign-box">
            <div class="sign-label">Индивидуальный предприниматель или иное уполномоченное лицо</div>
            <div class="sig-slot">${sigImgHtml}</div>
            <div class="fio-slot">${fioImgHtml}</div>
          </div>
          <div class="sub-caption">ОГРНИП ${escHtml(bankReq.ogrnip)} от ${escHtml(bankReq.ogrnipDate)} · ${escHtml(bankReq.shortName)}</div>
        </div>
        <div>
          <div class="sign-box">
            <div class="sign-label">Реквизиты свидетельства о гос. регистрации ИП</div>
            <div style="font-size:8.5px;font-weight:600;border-bottom:1px solid #111;padding-bottom:3px;flex:1;">
              ОГРНИП ${escHtml(bankReq.ogrnip)} от ${escHtml(bankReq.ogrnipDate)}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="transfer-section">
      <div class="transfer-col">
        <div class="t-row"><span class="t-k">Основание передачи (сдачи) [8]:</span><span class="t-v">Оферта Horeca.tech · Отчёт № ${escHtml(settlement.docNumber)} от ${escHtml(docDateRu)}</span></div>
        <div class="t-row"><span class="t-k">Услуги сдал [10]:</span><span class="t-v">ИП ${escHtml(bankReq.signerName)}</span></div>
        <div class="t-row"><span class="t-k">Дата оказания услуг [11]:</span><span class="t-v">${escHtml(docDateQuoted)}</span></div>
        <div class="sign-box" style="margin-top:8px;">
          <div class="sign-label">Ответственный за оформление [14]</div>
          <div class="sig-slot">${sigImgHtml}</div>
          <div class="fio-slot">${fioImgHtml}</div>
        </div>
      </div>

      <div class="transfer-col">
        <div class="t-row"><span class="t-k">Покупатель [19]:</span><span class="t-v">${escHtml(buyerName)}${buyerInn ? `, ИНН ${escHtml(buyerInn)}` : ""}</span></div>
        <div class="t-row"><span class="t-k">Услуги принял [15]:</span><span class="t-v">Уполномоченный представитель HR-агентства</span></div>
        <div class="t-row"><span class="t-k">Дата принятия [16]:</span><span class="t-v">${escHtml(docDateQuoted)}</span></div>
        <div class="sign-box" style="margin-top:8px;">
          <div class="sign-label">Подпись покупателя [18]</div>
          <div class="sig-slot"></div>
          <div class="fio-slot"></div>
        </div>
      </div>
    </div>

    <div class="footer-note">
      <b>Справка к расчёту (Отчёт № ${escHtml(settlement.docNumber)} за ${escHtml(monthLabel)}):</b>
      подтверждено смен: <b>${settlement.shiftsCount}</b> (${settlement.confirmedHours} ч) на общую сумму по отелям <b>${fmtMoney(settlement.grossAmountRub)} ₽</b>.
      Комиссия сервиса Horeca.tech (${settlement.commissionPct}%) — <b>${fmtMoney(settlement.commissionAmountRub)} ₽</b> (в т.ч. НДС ${settlement.commissionVatPct}% — ${fmtMoney(settlement.commissionVatRub)} ₽), закрывается настоящим УПД.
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

/**
 * Отчёт агента / Акт оказанных услуг сервиса Horeca.tech (печатная PDF-форма)
 * для HR-агентства с разбивкой по отелям и реестром подтверждённых смен за месяц.
 */
export function buildAgencyReportPdfResponse(params: {
  settlement: AgencySettlementRecordLike;
  agencyOrg: OrgDocPartyLike;
}): NextResponse {
  const { settlement, agencyOrg } = params;
  const bankReq = getPlatformBankRequisites();
  const { signatureDataUri, fioDataUri } = getPlatformSignatureAssets();
  const details = parseAgencySettlementDetails(settlement.detailsJson);
  const monthLabel = details.monthLabel || agencySettlementMonthLabel(settlement.year, settlement.month);
  const docDateRu = fmtDateRu(settlement.periodTo);
  const periodFromRu = fmtDateRu(settlement.periodFrom);
  const periodToRu = fmtDateRu(settlement.periodTo);
  const agencyLegal = agencyOrg.legalName || agencyOrg.name;

  const hotelRowsHtml = details.hotels
    .map(
      (h, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td><b>${escHtml(h.hotelName)}</b>${h.hotelInn ? `<div style="color:#666;font-size:10px;">ИНН ${escHtml(h.hotelInn)}</div>` : ""}</td>
        <td class="num">${h.shiftsCount}</td>
        <td class="num">${h.hours}</td>
        <td class="num">${fmtMoney(h.grossAmount)}</td>
        <td class="num"><b>${fmtMoney(h.commissionAmount)}</b></td>
        <td class="num">${fmtMoney(h.netPayout)}</td>
      </tr>`,
    )
    .join("");

  const shiftRowsHtml = details.shifts
    .map(
      (s, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td class="nowrap">${escHtml(fmtDateRu(new Date(s.shiftDateIso)))}</td>
        <td>${escHtml(s.hotelName)}</td>
        <td>${escHtml(s.positionName)} · ${escHtml(s.departmentName)}</td>
        <td>${escHtml(s.workerName)}</td>
        <td class="num">${s.hours}</td>
        <td class="num">${fmtMoney(s.hourlyRate)}</td>
        <td class="num">${fmtMoney(s.grossAmount)}</td>
        <td class="num">${fmtMoney(s.commissionAmount)}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Отчёт агента № ${escHtml(settlement.docNumber)} за ${escHtml(monthLabel)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; color: #111; margin: 0; padding: 24px; background: #fff; font-size: 12px; line-height: 1.45; }
    .toolbar { max-width: 860px; margin: 0 auto 16px auto; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #f4f4f5; border-radius: 12px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #111; color: #fff; }
    .btn-secondary { background: #fff; color: #111; border: 1px solid #d4d4d8; }
    .wrap { max-width: 860px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 18px; font-weight: 700; }
    h2 { margin: 22px 0 8px 0; font-size: 13.5px; font-weight: 700; }
    .brand { font-weight: 700; font-size: 15px; }
    .brand span { color: #4F46E5; }
    .meta { margin-bottom: 16px; }
    .meta-row { display: flex; gap: 10px; margin-bottom: 5px; }
    .meta-k { width: 150px; color: #555; flex-shrink: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
    th, td { border: 1px solid #d4d4d8; padding: 6px 8px; text-align: left; }
    th { background: #f4f4f5; font-size: 10px; text-transform: uppercase; letter-spacing: 0.02em; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .totals { margin-top: 14px; margin-left: auto; width: 370px; font-size: 12px; }
    .totals div { display: flex; justify-content: space-between; padding: 3px 0; }
    .totals .grand { border-top: 2px solid #111; margin-top: 6px; padding-top: 7px; font-weight: 700; font-size: 13.5px; }
    .signs { margin-top: 28px; padding-top: 16px; border-top: 1px solid #d4d4d8; display: grid; grid-template-columns: 1fr 1fr; gap: 28px; }
    .sign-line { position: relative; border-bottom: 1px solid #111; height: 26px; margin-top: 14px; }
    .sign-sig-img { position: absolute; bottom: -5px; left: 32%; transform: translateX(-50%); height: 44px; width: auto; mix-blend-mode: multiply; }
    .sign-fio-img { position: absolute; bottom: 1px; right: 6px; height: 20px; max-width: 130px; width: auto; mix-blend-mode: multiply; }
    .note { margin-top: 18px; padding: 10px 12px; background: #f4f4f5; border-radius: 8px; font-size: 11px; color: #333; }
    @media print { .toolbar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><b>Отчёт № ${escHtml(settlement.docNumber)}</b> за ${escHtml(monthLabel)}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn btn-primary" onclick="window.print()">Распечатать / Сохранить PDF</button>
      <a class="btn btn-secondary" href="../${encodeURIComponent(settlement.id)}/upd?format=pdf">Открыть УПД (PDF)</a>
      <a class="btn btn-secondary" href="../${encodeURIComponent(settlement.id)}/upd?format=xml">УПД XML 5.03</a>
    </div>
  </div>

  <div class="wrap">
    <div class="top">
      <div>
        <h1>Отчёт об оказании услуг сервиса № ${escHtml(settlement.docNumber)} от ${escHtml(docDateRu)}</h1>
        <div style="color:#555;margin-top:4px;">Отчётный период: ${escHtml(periodFromRu)} — ${escHtml(periodToRu)} (${escHtml(monthLabel)})</div>
      </div>
      <div class="brand">Horeca<span>.tech</span></div>
    </div>

    <div class="meta">
      <div class="meta-row">
        <div class="meta-k">Исполнитель (Сервис):</div>
        <div><b>${escHtml(bankReq.shortName)}</b>, ИНН ${escHtml(bankReq.inn)}, ОГРНИП ${escHtml(bankReq.ogrnip)}</div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Заказчик (HR-агентство):</div>
        <div><b>${escHtml(agencyLegal)}</b>${agencyOrg.inn ? `, ИНН ${escHtml(agencyOrg.inn)}` : ""}${agencyOrg.kpp ? `, КПП ${escHtml(agencyOrg.kpp)}` : ""}</div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Основание:</div>
        <div>Договор-оферта на использование платформы Horeca.tech (комиссия сервиса ${settlement.commissionPct}% от подтверждённого оборота по сменам)</div>
      </div>
    </div>

    <h2>1. Сводка по отелям за ${escHtml(monthLabel)}</h2>
    <table>
      <thead>
        <tr>
          <th style="width:28px;">№</th>
          <th>Отель (заказчик смен)</th>
          <th class="num">Смен</th>
          <th class="num">Часов</th>
          <th class="num">Оборот (100%), ₽</th>
          <th class="num">Комиссия (${settlement.commissionPct}%), ₽</th>
          <th class="num">Итого агентству, ₽</th>
        </tr>
      </thead>
      <tbody>
        ${hotelRowsHtml}
      </tbody>
    </table>

    <div class="totals">
      <div><span>Подтверждено смен / часов:</span><b>${settlement.shiftsCount} смен / ${settlement.confirmedHours} ч</b></div>
      <div><span>Оборот по сменам отелей (100%):</span><b>${fmtMoney(settlement.grossAmountRub)} ₽</b></div>
      <div><span>Комиссия сервиса Horeca.tech (${settlement.commissionPct}%):</span><b>${fmtMoney(settlement.commissionAmountRub)} ₽</b></div>
      <div><span>В т.ч. НДС (${settlement.commissionVatPct}% по ставке 5/105):</span><b>${fmtMoney(settlement.commissionVatRub)} ₽</b></div>
      <div class="grand"><span>К зачёту / оплате комиссии по УПД № ${escHtml(settlement.updNumber)}:</span><span>${fmtMoney(settlement.commissionAmountRub)} ₽</span></div>
    </div>

    <h2>2. Детальный реестр подтверждённых смен (${details.shifts.length})</h2>
    <table>
      <thead>
        <tr>
          <th style="width:26px;">№</th>
          <th>Дата</th>
          <th>Отель</th>
          <th>Должность · ЦФО</th>
          <th>Сотрудник</th>
          <th class="num">Часы</th>
          <th class="num">Ставка</th>
          <th class="num">Сумма</th>
          <th class="num">Комиссия</th>
        </tr>
      </thead>
      <tbody>
        ${shiftRowsHtml}
      </tbody>
    </table>

    <div class="note">
      Закрывающие документы за услуги персонала выставляются HR-агентством непосредственно отелям (100% стоимости смен + НДС агентства).
      Настоящий отчёт и УПД № <b>${escHtml(settlement.updNumber)}</b> закрывают комиссию сервиса Horeca.tech (${settlement.commissionPct}%, в т.ч. НДС ${settlement.commissionVatPct}%).
    </div>

    <div class="signs">
      <div>
        <div style="font-weight:700;">От Исполнителя (Horeca.tech):</div>
        <div style="color:#555;font-size:11px;">${escHtml(bankReq.shortName)}</div>
        <div class="sign-line">
          ${signatureDataUri ? `<img src="${signatureDataUri}" alt="Подпись" class="sign-sig-img" />` : ""}
          ${fioDataUri ? `<img src="${fioDataUri}" alt="${escHtml(bankReq.signerName)}" class="sign-fio-img" />` : ""}
        </div>
        <div style="font-size:10px;color:#666;margin-top:3px;">Подпись / ${escHtml(bankReq.signerName)}</div>
      </div>

      <div>
        <div style="font-weight:700;">От Заказчика (HR-агентство):</div>
        <div style="color:#555;font-size:11px;">${escHtml(agencyLegal)}</div>
        <div class="sign-line"></div>
        <div style="font-size:10px;color:#666;margin-top:3px;">Подпись / Расшифровка / М.П.</div>
      </div>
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

/**
 * Печатная форма PDF УПД (статус 1) от HR-агентства -> Отелю (100% услуг персонала + НДС агентства).
 * Зеркально повторяет XML ФНС 5.03 из `/api/hr/export-upd`.
 */
export function buildHotelAgencyUpdPdfResponse(params: {
  docNumber: string;
  docDate: Date;
  periodFrom: Date;
  periodTo: Date;
  buyer: { legalName: string; inn: string; kpp?: string | null; address?: string | null };
  summary: AgencyTimesheetSummary;
}): NextResponse {
  const { docNumber, docDate, periodFrom, periodTo, buyer, summary } = params;
  const docDateRu = fmtDateRu(docDate);
  const docDateQuoted = fmtDateQuotedRu(docDate);
  const periodStr = `за период с ${fmtDateRu(periodFrom)} по ${fmtDateRu(periodTo)} г.`;
  const contractSuffix = summary.contractNumber
    ? `, Договор № ${summary.contractNumber}${summary.contractDate ? ` от ${summary.contractDate} г.` : ""}`
    : "";

  const sellerName = summary.agencyLegalName || summary.agencyName;
  const sellerInnKpp = [summary.agencyInn || "—", summary.agencyKpp].filter(Boolean).join(" / ");
  const buyerInnKpp = [buyer.inn || "—", buyer.kpp].filter(Boolean).join(" / ");
  const vatLabel = summary.vatRate > 0 ? `${summary.vatRate}%` : "без НДС";

  const rowsHtml = summary.groupedLines
    .map(
      (line, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td>${escHtml(`${line.serviceName} ${periodStr}${contractSuffix} (${line.departmentName})`)}</td>
        <td class="center">356</td>
        <td class="center">Час</td>
        <td class="num">${fmtMoney(line.hours)}</td>
        <td class="num">${fmtMoney(line.hourlyRate)}</td>
        <td class="num">${fmtMoney(line.subtotal)}</td>
        <td class="center">${escHtml(vatLabel)}</td>
        <td class="num">${summary.vatRate > 0 ? fmtMoney(line.vatAmount) : "—"}</td>
        <td class="num"><b>${fmtMoney(line.totalWithVat)}</b></td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>УПД № ${escHtml(docNumber)} от ${escHtml(docDateRu)} — ${escHtml(sellerName)}</title>
  <style>
    @page { size: A4 landscape; margin: 9mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, -apple-system, BlinkMacSystemFont, "Inter", sans-serif; color: #111; margin: 0; padding: 18px; background: #fff; font-size: 9.5px; line-height: 1.3; }
    .toolbar { max-width: 1120px; margin: 0 auto 14px auto; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 14px; background: #f4f4f5; border-radius: 12px; font-size: 12px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; border: 0; border-radius: 999px; padding: 8px 16px; font-size: 12px; font-weight: 500; cursor: pointer; text-decoration: none; background: #111; color: #fff; }
    .sheet { max-width: 1120px; margin: 0 auto; }
    .upd-header { display: grid; grid-template-columns: 165px 1fr; gap: 10px; border-bottom: 1.5px solid #111; padding-bottom: 8px; margin-bottom: 8px; }
    .upd-left { border-right: 1.5px solid #111; padding-right: 8px; }
    .upd-title { font-size: 10.5px; font-weight: 700; margin-bottom: 6px; }
    .status-box { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: 1.5px solid #111; font-size: 12px; font-weight: 700; }
    .sf-title { display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px solid #111; padding-bottom: 5px; margin-bottom: 6px; }
    .sf-title h1 { margin: 0; font-size: 13px; font-weight: 700; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; }
    .meta-line { display: flex; gap: 6px; padding: 1.5px 0; border-bottom: 0.5px solid #d4d4d8; }
    .meta-k { color: #444; flex-shrink: 0; width: 145px; }
    .meta-v { font-weight: 600; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 8px; }
    table.items th, table.items td { border: 1px solid #111; padding: 5px 6px; vertical-align: middle; }
    table.items th { background: #f4f4f5; font-size: 8px; font-weight: 700; text-align: center; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .center { text-align: center; }
    .total-row td { font-weight: 700; background: #f8f8fa; }
    .signs { margin-top: 18px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
    .sign-card { border: 1px solid #d4d4d8; border-radius: 4px; padding: 10px; }
    .sign-line { border-bottom: 1px solid #111; height: 24px; margin-top: 14px; }
    @media print { .toolbar { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><b>УПД № ${escHtml(docNumber)}</b> от ${escHtml(docDateRu)} · ${escHtml(sellerName)} → ${escHtml(buyer.legalName)}</div>
    <button class="btn" onclick="window.print()">Распечатать / Сохранить PDF</button>
  </div>

  <div class="sheet">
    <div class="upd-header">
      <div class="upd-left">
        <div class="upd-title">Универсальный передаточный документ</div>
        <div>Статус: <span class="status-box">${summary.vatRate > 0 ? "1" : "2"}</span></div>
      </div>
      <div>
        <div class="sf-title">
          <h1>Счёт-фактура / УПД № ${escHtml(docNumber)} от ${escHtml(docDateQuoted)}</h1>
          <span style="font-size:8px;color:#555;">Постановление Правительства РФ № 1137 · ФНС 5.03</span>
        </div>
        <div class="meta-grid">
          <div class="meta-line"><span class="meta-k">Продавец (HR-агентство):</span><span class="meta-v">${escHtml(sellerName)}</span></div>
          <div class="meta-line"><span class="meta-k">Покупатель (Отель):</span><span class="meta-v">${escHtml(buyer.legalName)}</span></div>
          <div class="meta-line"><span class="meta-k">ИНН/КПП продавца:</span><span class="meta-v">${escHtml(sellerInnKpp)}</span></div>
          <div class="meta-line"><span class="meta-k">ИНН/КПП покупателя:</span><span class="meta-v">${escHtml(buyerInnKpp)}</span></div>
          <div class="meta-line"><span class="meta-k">Основание:</span><span class="meta-v">${escHtml(summary.contractNumber ? `Договор № ${summary.contractNumber}${summary.contractDate ? ` от ${summary.contractDate}` : ""}` : "Оферта Horeca.tech")}</span></div>
          <div class="meta-line"><span class="meta-k">Валюта:</span><span class="meta-v">Российский рубль, 643</span></div>
        </div>
      </div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th style="width:26px;">№</th>
          <th>Наименование услуг (по ЦФО)</th>
          <th style="width:42px;">ОКЕИ</th>
          <th style="width:42px;">Ед.</th>
          <th style="width:62px;">Кол-во (ч)</th>
          <th style="width:76px;">Цена</th>
          <th style="width:86px;">Сумма без НДС</th>
          <th style="width:52px;">НДС</th>
          <th style="width:76px;">Сумма НДС</th>
          <th style="width:92px;">Всего с НДС</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr class="total-row">
          <td colspan="4" style="text-align:right;">Итого:</td>
          <td class="num">${fmtMoney(summary.totalHours)}</td>
          <td></td>
          <td class="num">${fmtMoney(summary.subtotal)}</td>
          <td class="center">X</td>
          <td class="num">${summary.vatRate > 0 ? fmtMoney(summary.vatAmount) : "—"}</td>
          <td class="num">${fmtMoney(summary.totalWithVat)}</td>
        </tr>
      </tbody>
    </table>

    <div class="signs">
      <div class="sign-card">
        <div><b>Услуги сдал (HR-агентство):</b> ${escHtml(sellerName)}</div>
        <div class="sign-line"></div>
        <div style="font-size:8px;color:#666;margin-top:2px;">Должность / Подпись / ФИО / М.П.</div>
      </div>
      <div class="sign-card">
        <div><b>Услуги принял (Отель):</b> ${escHtml(buyer.legalName)}</div>
        <div class="sign-line"></div>
        <div style="font-size:8px;color:#666;margin-top:2px;">Должность / Подпись / ФИО / М.П.</div>
      </div>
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
