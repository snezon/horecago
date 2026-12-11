import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import { DIRECT_PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";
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

  const workerAmount = onlyUnpaid ? ts.directTotals.unpaidAmount : ts.directTotals.totalAmount;
  const commissionAmount = onlyUnpaid
    ? ts.directTotals.unpaidCommission
    : ts.directTotals.platformCommission;
  const grandTotal = Math.round((workerAmount + commissionAmount) * 100) / 100;

  const invoiceNum = `HT-${fromStr.replace(/-/g, "")}-${ctx.org.id.slice(-4).toUpperCase()}`;
  const todayRu = now.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });

  const detailRows = ts.directWorkers
    .flatMap((w) =>
      w.shifts
        .filter((sh) => (!onlyUnpaid ? true : sh.payoutStatus !== "PAID"))
        .map((sh) => ({
          workerName: w.workerName,
          workerInn: w.workerInn || "не указан",
          date: sh.date.toLocaleDateString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            timeZone: "Europe/Moscow",
          }),
          position: sh.positionName,
          hours: sh.actualHours,
          rate: sh.hourlyRate,
          amount: sh.amount,
          commission: sh.platformCommission,
        })),
    );

  const payerName = ctx.org.legalName || ctx.org.name;
  const payerDetails = [
    payerName,
    ctx.org.inn ? `ИНН ${ctx.org.inn}` : null,
    ctx.org.kpp ? `КПП ${ctx.org.kpp}` : null,
    ctx.org.address || null,
  ]
    .filter(Boolean)
    .join(", ");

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

    <div class="meta">
      <div class="meta-row">
        <div class="meta-k">Получатель:</div>
        <div><b>ИП Иванова Снежана Игоревна</b>, ИНН 310259579703, ОГРНИП 315313000011285 (Платформа Horeca.tech · номинальный счёт Jump.Finance / Т-Банк)</div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Плательщик:</div>
        <div><b>${escHtml(payerDetails)}</b></div>
      </div>
      <div class="meta-row">
        <div class="meta-k">Основание:</div>
        <div>Агентский договор / оферта платформы Horeca.tech (Модель 1: выплата самозанятым исполнителям + вознаграждение платформы ${DIRECT_PLATFORM_COMMISSION_PCT}%)</div>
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
          <td>Транзитные средства на выплату самостоятельным исполнителям (самозанятым, НПД) за закрытые смены (${escHtml(fromStr)} — ${escHtml(toStr)}). Без НДС — чеки НПД формируются на ИНН заказчика через Jump.Finance.</td>
          <td class="num">${detailRows.length} смен</td>
          <td class="num">${fmtMoney(workerAmount)}</td>
        </tr>
        <tr>
          <td>2</td>
          <td>Вознаграждение платформы Horeca.tech (${DIRECT_PLATFORM_COMMISSION_PCT}% от суммы выплат самостоятельным исполнителям). Без НДС (УСН) — закрывается УПД / Актом в ЭДО.</td>
          <td class="num">1 усл.</td>
          <td class="num">${fmtMoney(commissionAmount)}</td>
        </tr>
      </tbody>
    </table>

    <div class="totals">
      <div><span>Выплата исполнителям (НПД):</span><b>${fmtMoney(workerAmount)} ₽</b></div>
      <div><span>Комиссия платформы (${DIRECT_PLATFORM_COMMISSION_PCT}%):</span><b>${fmtMoney(commissionAmount)} ₽</b></div>
      <div><span>НДС:</span><b>Без НДС</b></div>
      <div class="grand"><span>Итого к оплате с р/с:</span><span>${fmtMoney(grandTotal)} ₽</span></div>
    </div>

    ${
      detailRows.length > 0
        ? `
    <h2 style="font-size:14px;margin-top:28px;margin-bottom:6px;">Реестр закрытых смен самостоятельных исполнителей</h2>
    <table>
      <thead>
        <tr>
          <th>Дата</th>
          <th>Исполнитель (ИНН)</th>
          <th>Должность</th>
          <th class="num">Часы</th>
          <th class="num">Ставка</th>
          <th class="num">Исполнителю</th>
          <th class="num">Комиссия ${DIRECT_PLATFORM_COMMISSION_PCT}%</th>
        </tr>
      </thead>
      <tbody>
        ${detailRows
          .map(
            (r) => `<tr>
          <td>${escHtml(r.date)}</td>
          <td>${escHtml(r.workerName)} <span style="color:#666;">(${escHtml(r.workerInn)})</span></td>
          <td>${escHtml(r.position)}</td>
          <td class="num">${r.hours} ч</td>
          <td class="num">${formatRub(r.rate)} ₽</td>
          <td class="num">${fmtMoney(r.amount)} ₽</td>
          <td class="num">${fmtMoney(r.commission)} ₽</td>
        </tr>`,
          )
          .join("")}
      </tbody>
    </table>`
        : `<div class="note">За выбранный период нет неоплаченных закрытых смен самостоятельных исполнителей.</div>`
    }

    <div class="note">
      <b>Закрывающие документы для бухгалтерии:</b> после зачисления средств с расчётного счёта на номинальный счёт Jump.Finance исполнители получают 100% ставки, в ФНС автоматически формируются чеки НПД на ИНН вашей организации, а платформа Horeca.tech направляет УПД / Акт на сумму вознаграждения (${fmtMoney(commissionAmount)} ₽) в ЭДО (Контур.Диадок).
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
