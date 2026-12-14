import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import {
  buildAgencyGostQrPayload,
  generateAgencyPayoutQrSvg,
  parseFrozenAgencyRequisites,
} from "@/lib/domain/agency-payouts";
import { getPlatformBankRequisites } from "@/lib/domain/platform-requisites";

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
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const reqRow = await prisma.agencyPayoutRequest.findUnique({
    where: { id: params.id },
    include: { agencyOrg: { select: { name: true, legalName: true } } },
  });
  if (!reqRow) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const requisites = parseFrozenAgencyRequisites(reqRow.requisitesJson);
  if (!requisites) {
    return NextResponse.json({ error: "INVALID_REQUISITES" }, { status: 422 });
  }

  const payer = getPlatformBankRequisites();
  const qrPayload = buildAgencyGostQrPayload({
    requisites,
    amountRub: reqRow.netPayoutRub,
    purpose: reqRow.purpose,
    payerInn: payer.inn,
  });
  const qrSvg = await generateAgencyPayoutQrSvg(qrPayload);

  const dateRu = reqRow.createdAt.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });

  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>QR-оплата ${escHtml(reqRow.requestNumber)} — ${escHtml(requisites.legalName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Inter", Arial, sans-serif; background: #f4f4f5; color: #111; margin: 0; padding: 24px 16px; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border-radius: 24px; padding: 28px; box-shadow: 0 10px 30px rgba(0,0,0,0.06); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; border-bottom: 1px solid #e4e4e7; padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 20px; font-weight: 700; }
    .sub { font-size: 12px; color: #666; margin-top: 4px; }
    .badge { display: inline-flex; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; background: ${reqRow.status === "PAID" ? "#ECFCCB; color: #3F6212" : "#F4F4F5; color: #111"}; }
    .grid { display: grid; grid-template-columns: 280px 1fr; gap: 24px; align-items: start; }
    @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
    .qr-box { background: #fff; border: 1px solid #e4e4e7; border-radius: 18px; padding: 14px; text-align: center; }
    .qr-box svg { width: 100%; height: auto; display: block; }
    .qr-hint { font-size: 11px; color: #555; margin-top: 10px; line-height: 1.4; }
    .sum-box { background: #f4f4f5; border-radius: 16px; padding: 14px 16px; margin-bottom: 16px; }
    .sum-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #666; }
    .sum-val { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
    .sum-sub { font-size: 11.5px; color: #555; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .rows { font-size: 12.5px; line-height: 1.45; }
    .row { padding: 6px 0; border-bottom: 1px solid #f4f4f5; }
    .k { font-size: 11px; color: #71717a; }
    .v { font-weight: 600; word-break: break-word; font-variant-numeric: tabular-nums; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 18px; padding-top: 16px; border-top: 1px solid #e4e4e7; }
    .btn { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; padding: 9px 16px; font-size: 12px; font-weight: 500; text-decoration: none; border: 0; cursor: pointer; }
    .btn-dark { background: #111; color: #fff; }
    .btn-light { background: #f4f4f5; color: #111; }
    @media print { body { background: #fff; padding: 0; } .card { box-shadow: none; } .actions { display: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <h1>Платёж HR-агентству · ${escHtml(reqRow.requestNumber)}</h1>
        <div class="sub">Заявка от ${escHtml(dateRu)} · ${reqRow.shiftsCount} смен (${reqRow.confirmedHours} ч) · ГОСТ Р 56042-2014 (ST00012)</div>
      </div>
      <span class="badge">${reqRow.status === "PAID" ? "Оплачено" : reqRow.status === "CANCELLED" ? "Отменена" : "Ожидает перевода"}</span>
    </div>

    <div class="grid">
      <div class="qr-box">
        ${qrSvg}
        <div class="qr-hint">
          Откройте приложение <b>Т-Бизнес</b> → «Оплатить по QR» и наведите камеру.<br/>
          Все реквизиты, сумма и назначение с кодом <b>${escHtml(reqRow.requestNumber)}</b> заполнятся автоматически.
        </div>
      </div>

      <div>
        <div class="sum-box">
          <div class="sum-label">К переводу HR-агентству</div>
          <div class="sum-val">${fmtMoney(reqRow.netPayoutRub)} ₽</div>
          <div class="sum-sub">
            Оборот: ${fmtMoney(reqRow.grossAmountRub)} ₽ · Комиссия ${reqRow.commissionPct}%: −${fmtMoney(reqRow.commissionAmountRub)} ₽
          </div>
        </div>

        <div class="rows">
          <div class="row"><div class="k">Получатель</div><div class="v">${escHtml(requisites.legalName)}</div></div>
          <div class="row"><div class="k">ИНН / КПП</div><div class="v">${escHtml(requisites.inn)}${requisites.kpp ? ` / ${escHtml(requisites.kpp)}` : ""}</div></div>
          <div class="row"><div class="k">Расчётный счёт</div><div class="v">${escHtml(requisites.bankAccount)}</div></div>
          <div class="row"><div class="k">Банк и БИК</div><div class="v">${escHtml(requisites.bankName)} · БИК ${escHtml(requisites.bankBik)}</div></div>
          <div class="row"><div class="k">Корр. счёт</div><div class="v">${escHtml(requisites.bankCorrAccount)}</div></div>
          <div class="row"><div class="k">Назначение платежа (для автосверки)</div><div class="v">${escHtml(reqRow.purpose)}</div></div>
        </div>
      </div>
    </div>

    <div class="actions">
      <a class="btn btn-dark" href="/api/admin/agency-payouts/${encodeURIComponent(reqRow.id)}/1c">Скачать платёжку 1С (.txt) для Т-Бизнеса</a>
      <button class="btn btn-light" onclick="window.print()">Распечатать</button>
      <a class="btn btn-light" href="/admin">← В админку</a>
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
