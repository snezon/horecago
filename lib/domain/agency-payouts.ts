import crypto from "crypto";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { formatRub } from "@/lib/datetime";
import { appUrl } from "@/lib/app-url";
import {
  assessAgencyPayoutRequisites,
  formatVatPurposeSuffix,
  normalizeAgencyVatRate,
} from "@/lib/domain/agency-requisites";
import { encodeWindows1251 } from "@/lib/domain/diadoc-upd";
import { PLATFORM_COMMISSION_PCT, roundRub } from "@/lib/domain/finance-shared";
import { notify } from "@/lib/domain/notify";
import { getPlatformBankRequisites } from "@/lib/domain/platform-requisites";
import { normalizeDigits } from "@/lib/domain/verification";
import { billableHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { logNonCriticalError } from "@/lib/guards";
import { sendTelegramAttachment, sendTelegramNotification } from "@/lib/telegram";

export interface FrozenAgencyPayoutRequisites {
  legalName: string;
  inn: string;
  kpp: string | null;
  bankAccount: string;
  bankBik: string;
  bankName: string;
  bankCorrAccount: string;
  vatRate: number;
}

export function parseFrozenAgencyRequisites(raw: string): FrozenAgencyPayoutRequisites | null {
  try {
    const o = JSON.parse(raw) as Partial<FrozenAgencyPayoutRequisites>;
    if (!o || !o.legalName || !o.inn || !o.bankAccount || !o.bankBik) return null;
    return {
      legalName: String(o.legalName),
      inn: String(o.inn),
      kpp: o.kpp ? String(o.kpp) : null,
      bankAccount: String(o.bankAccount),
      bankBik: String(o.bankBik),
      bankName: String(o.bankName || ""),
      bankCorrAccount: String(o.bankCorrAccount || ""),
      vatRate: typeof o.vatRate === "number" ? o.vatRate : 0,
    };
  } catch {
    return null;
  }
}

export function parseApplicationIds(raw: string): string[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  } catch {
    return [];
  }
}

export function generateAgencyPayoutRequestNumber(now: Date = new Date()): string {
  const msk = new Date(now.getTime() + 3 * 3_600_000);
  const y = msk.getUTCFullYear();
  const m = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(msk.getUTCDate()).padStart(2, "0");
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `PAY-${y}${m}${d}-${rand}`;
}

/**
 * Извлекает номер заявки на выплату HR-агентству (`PAY-YYYYMMDD-XXXX`) из назначения платежа.
 */
export function extractAgencyPayoutRequestNumber(payPurpose: string): string | null {
  const m = payPurpose.match(/\bPAY-\d{8}-[A-Z0-9]{4,8}\b/i);
  return m ? m[0].toUpperCase() : null;
}

function cleanQrValue(s: string): string {
  return s.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Формирует строку платёжного QR-кода по российскому стандарту ГОСТ Р 56042-2014 (`ST00012`)
 * для оплаты HR-агентству — сканируется в Т-Бизнес, СберБизнес, Альфа-Бизнес, Точке, ВТБ
 * и автоматически заполняет все поля платёжного поручения (включая код `PAY-...` для автосверки!).
 */
export function buildAgencyGostQrPayload(params: {
  requisites: FrozenAgencyPayoutRequisites;
  amountRub: number;
  purpose: string;
  payerInn?: string | null;
}): string {
  const { requisites } = params;
  const kopecks = Math.max(0, Math.round(params.amountRub * 100));
  const innDigits = normalizeDigits(requisites.inn, 12);
  const kppDigits = normalizeDigits(requisites.kpp, 9);

  const parts = [
    "ST00012",
    `Name=${cleanQrValue(requisites.legalName)}`,
    `PersonalAcc=${normalizeDigits(requisites.bankAccount, 20)}`,
    `BankName=${cleanQrValue(requisites.bankName)}`,
    `BIC=${normalizeDigits(requisites.bankBik, 9)}`,
    `CorrespAcc=${normalizeDigits(requisites.bankCorrAccount, 20)}`,
    `PayeeINN=${innDigits}`,
  ];
  if (innDigits.length === 10 && kppDigits.length === 9) {
    parts.push(`KPP=${kppDigits}`);
  }
  if (kopecks > 0) {
    parts.push(`Sum=${kopecks}`);
  }
  const cleanPurpose = cleanQrValue(params.purpose).slice(0, 210);
  if (cleanPurpose) {
    parts.push(`Purpose=${cleanPurpose}`);
  }
  const payerInnDigits = normalizeDigits(params.payerInn, 12);
  if (payerInnDigits.length === 10 || payerInnDigits.length === 12) {
    parts.push(`PayerINN=${payerInnDigits}`);
  }
  return parts.join("|");
}

export async function generateAgencyPayoutQrPng(payload: string): Promise<Buffer> {
  return QRCode.toBuffer(payload, {
    type: "png",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 512,
    color: { dark: "#111111", light: "#FFFFFF" },
  });
}

export async function generateAgencyPayoutQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 280,
    color: { dark: "#111111", light: "#FFFFFF" },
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

/**
 * Генерирует файл платёжного поручения в стандарте `1CClientBankExchange` (версия 1.03, Windows-1251)
 * для прямой загрузки в личный кабинет Т-Бизнеса (и других банков РФ) без mTLS-сертификата.
 */
export function generateAgencyPayout1CExchangeTxt(params: {
  requestNumber: string;
  createdAt: Date;
  amountRub: number;
  purpose: string;
  requisites: FrozenAgencyPayoutRequisites;
}): { filename: string; content: string; buffer: Buffer } {
  const payer = getPlatformBankRequisites();
  const { requisites } = params;
  const dateStr = fmtDateRu(params.createdAt);
  const docNumDigits = params.requestNumber.replace(/\D/g, "").slice(-6) || "1";
  const amountStr = params.amountRub.toFixed(2);
  const payeeInn = normalizeDigits(requisites.inn, 12);
  const payeeKpp = payeeInn.length === 10 ? normalizeDigits(requisites.kpp, 9) : "";

  const lines = [
    "1CClientBankExchange",
    "ВерсияФормата=1.03",
    "Кодировка=Windows",
    "Отправитель=Horeca.tech",
    `ДатаСоздания=${dateStr}`,
    "ВремяСоздания=12:00:00",
    `ДатаНачала=${dateStr}`,
    `ДатаКонца=${dateStr}`,
    `РасчСчет=${payer.accountNumber}`,
    "СекцияДокумент=Платежное поручение",
    `Номер=${docNumDigits}`,
    `Дата=${dateStr}`,
    `Сумма=${amountStr}`,
    `ПлательщикСчет=${payer.accountNumber}`,
    `Плательщик=${payer.legalName}`,
    `ПлательщикИНН=${payer.inn}`,
    "ПлательщикКПП=",
    `ПлательщикРасчСчет=${payer.accountNumber}`,
    `ПлательщикБанк1=${payer.bankName}`,
    `ПлательщикБИК=${payer.bik}`,
    `ПлательщикКорсчет=${payer.corrAccount}`,
    `ПолучательСчет=${normalizeDigits(requisites.bankAccount, 20)}`,
    `Получатель=${requisites.legalName}`,
    `ПолучательИНН=${payeeInn}`,
    `ПолучательКПП=${payeeKpp}`,
    `ПолучательРасчСчет=${normalizeDigits(requisites.bankAccount, 20)}`,
    `ПолучательБанк1=${requisites.bankName}`,
    `ПолучательБИК=${normalizeDigits(requisites.bankBik, 9)}`,
    `ПолучательКорсчет=${normalizeDigits(requisites.bankCorrAccount, 20)}`,
    "ВидПлатежа=электронно",
    "ВидОплаты=01",
    "Очередность=5",
    `НазначениеПлатежа=${cleanQrValue(params.purpose).slice(0, 210)}`,
    "КонецДокумента",
    "КонецФайла",
  ];

  const content = lines.join("\r\n") + "\r\n";
  return {
    filename: `${params.requestNumber}_tbank_1c.txt`,
    content,
    buffer: encodeWindows1251(content),
  };
}

export type CreateAgencyPayoutResult =
  | {
      ok: true;
      requestId: string;
      requestNumber: string;
      shiftsCount: number;
      grossAmountRub: number;
      commissionAmountRub: number;
      netPayoutRub: number;
    }
  | {
      ok: false;
      code: "MISSING_REQUISITES" | "NO_PAYABLE_SHIFTS";
      missing?: string[];
    };

/**
 * Атомарно создаёт заявку HR-агентства на выплату по всем подтверждённым неоплаченным сменам,
 * переводит эти смены в `PROCESSING` (защита от двойной выплаты) и отправляет ГОСТ-QR в Telegram админу.
 */
export async function createAgencyPayoutRequest(params: {
  agencyOrgId: string;
  requestedByUserId?: string;
  sendTelegram?: boolean;
}): Promise<CreateAgencyPayoutResult> {
  const agency = await prisma.org.findUnique({
    where: { id: params.agencyOrgId },
    select: {
      id: true,
      name: true,
      legalName: true,
      inn: true,
      kpp: true,
      bankAccount: true,
      bankBik: true,
      bankName: true,
      bankCorrAccount: true,
      vatRate: true,
    },
  });

  if (!agency) {
    return { ok: false, code: "MISSING_REQUISITES", missing: ["организация не найдена"] };
  }

  const reqCheck = assessAgencyPayoutRequisites(agency);
  if (!reqCheck.ready) {
    return { ok: false, code: "MISSING_REQUISITES", missing: reqCheck.missing };
  }

  const frozenReq: FrozenAgencyPayoutRequisites = {
    legalName: (agency.legalName ?? agency.name).trim(),
    inn: normalizeDigits(agency.inn, 12),
    kpp: normalizeDigits(agency.kpp, 9) || null,
    bankAccount: normalizeDigits(agency.bankAccount, 20),
    bankBik: normalizeDigits(agency.bankBik, 9),
    bankName: (agency.bankName ?? "").trim(),
    bankCorrAccount: normalizeDigits(agency.bankCorrAccount, 20),
    vatRate: normalizeAgencyVatRate(agency.vatRate) ?? 0,
  };

  const created = await prisma.$transaction(async (tx) => {
    const apps = await tx.application.findMany({
      where: {
        agencyId: params.agencyOrgId,
        status: "HIRED",
        payoutStatus: { in: ["PENDING", "READY"] },
        outcome: { not: "NO_SHOW" },
        OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
        shift: { status: { not: "CANCELLED" } },
      },
      include: {
        shift: true,
      },
      orderBy: { shift: { shiftStart: "asc" } },
    });

    if (apps.length === 0) return null;

    const links = await tx.hotelAgencyLink.findMany({
      where: { agencyOrgId: params.agencyOrgId },
      select: { clientOrgId: true, commissionPct: true },
    });
    const linkComm = new Map(links.map((l) => [l.clientOrgId, l.commissionPct]));

    const appIds: string[] = [];
    let totalHours = 0;
    let grossAmountRub = 0;
    let commissionAmountRub = 0;

    for (const app of apps) {
      const hours = billableHoursOf(app, app.shift);
      if (hours <= 0) continue;
      const rate = effectiveHourlyRate(app, app.shift);
      const gross = roundRub(hours * rate);
      if (gross <= 0) continue;

      const commPct =
        app.snapshotCommissionPct ??
        (app.shift.orgId ? linkComm.get(app.shift.orgId) : undefined) ??
        PLATFORM_COMMISSION_PCT;
      const comm = roundRub((gross * commPct) / 100);

      appIds.push(app.id);
      totalHours = Math.round((totalHours + hours) * 100) / 100;
      grossAmountRub = roundRub(grossAmountRub + gross);
      commissionAmountRub = roundRub(commissionAmountRub + comm);
    }

    if (appIds.length === 0 || grossAmountRub <= 0) return null;

    const netPayoutRub = roundRub(Math.max(0, grossAmountRub - commissionAmountRub));
    if (netPayoutRub <= 0) return null;

    // Атомарно переводим выбранные смены в PROCESSING (CAS: только PENDING/READY)
    const claimed = await tx.application.updateMany({
      where: {
        id: { in: appIds },
        payoutStatus: { in: ["PENDING", "READY"] },
      },
      data: { payoutStatus: "PROCESSING" },
    });
    if (claimed.count !== appIds.length) {
      // Гонка параллельных кликов — откатываем транзакцию
      throw new Error("CONCURRENT_PAYOUT_CLAIM");
    }

    const requestNumber = generateAgencyPayoutRequestNumber();
    const effectiveCommPct =
      grossAmountRub > 0
        ? Math.round((commissionAmountRub / grossAmountRub) * 10000) / 100
        : PLATFORM_COMMISSION_PCT;
    const vatSuffix = formatVatPurposeSuffix(
      normalizeAgencyVatRate(frozenReq.vatRate) ?? 0,
      netPayoutRub,
    );
    const purpose = `Выплата HR-агентству по заявке ${requestNumber} за ${appIds.length} смен (за вычетом комиссии сервиса ${effectiveCommPct}%). ${vatSuffix}`.slice(
      0,
      210,
    );

    return tx.agencyPayoutRequest.create({
      data: {
        requestNumber,
        agencyOrgId: params.agencyOrgId,
        status: "PENDING",
        shiftsCount: appIds.length,
        confirmedHours: totalHours,
        grossAmountRub,
        commissionPct: effectiveCommPct,
        commissionAmountRub,
        netPayoutRub,
        purpose,
        requisitesJson: JSON.stringify(frozenReq),
        applicationIdsJson: JSON.stringify(appIds),
        requestedByUserId: params.requestedByUserId ?? null,
      },
    });
  });

  if (!created) {
    return { ok: false, code: "NO_PAYABLE_SHIFTS" };
  }

  // Отправляем в Telegram админу: картинка ГОСТ-QR + реквизиты + сумма к переводу + ссылка на /admin
  if (params.sendTelegram !== false) {
    const payer = getPlatformBankRequisites();
    const qrPayload = buildAgencyGostQrPayload({
      requisites: frozenReq,
      amountRub: created.netPayoutRub,
      purpose: created.purpose,
      payerInn: payer.inn,
    });
    const caption = [
      `💸 Заявка на выплату HR-агентству ${created.requestNumber}`,
      `Агентство: ${frozenReq.legalName}`,
      `ИНН: ${frozenReq.inn}${frozenReq.kpp ? ` · КПП: ${frozenReq.kpp}` : ""}`,
      `Счёт: ${frozenReq.bankAccount}`,
      `БИК: ${frozenReq.bankBik} (${frozenReq.bankName})`,
      `Корр. счёт: ${frozenReq.bankCorrAccount}`,
      ``,
      `Смен: ${created.shiftsCount} (${created.confirmedHours} ч)`,
      `Оборот (100%): ${formatRub(Math.round(created.grossAmountRub))} ₽`,
      `Комиссия Horeca.tech (${created.commissionPct}%): −${formatRub(Math.round(created.commissionAmountRub))} ₽`,
      `К переводу: ${created.netPayoutRub.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`,
      ``,
      `Назначение: ${created.purpose}`,
      `📱 Отсканируйте QR-код в приложении Т-Бизнеса — платёжка заполнится сама.`,
      `Админка / 1С-файл: ${appUrl("/admin")}`,
    ].join("\n");

    try {
      const pngBuffer = await generateAgencyPayoutQrPng(qrPayload);
      const qrFile = new File([new Uint8Array(pngBuffer)], `${created.requestNumber}_qr.png`, {
        type: "image/png",
      });
      const sent = await sendTelegramAttachment({ file: qrFile, caption });
      if (!sent.ok) {
        await sendTelegramNotification(caption).catch((err) =>
          logNonCriticalError("agency.payout.telegramFallback", err),
        );
      }
    } catch (err) {
      logNonCriticalError("agency.payout.telegramQr", err);
      await sendTelegramNotification(caption).catch(() => {});
    }
  }

  return {
    ok: true,
    requestId: created.id,
    requestNumber: created.requestNumber,
    shiftsCount: created.shiftsCount,
    grossAmountRub: created.grossAmountRub,
    commissionAmountRub: created.commissionAmountRub,
    netPayoutRub: created.netPayoutRub,
  };
}

/**
 * Помечает заявку на выплату HR-агентству оплаченной (автоматически по выписке Т-Банка или вручную в /admin)
 * и переводит все связанные смены в `PAID` с уведомлением HR-агентству.
 */
export async function markAgencyPayoutRequestPaid(params: {
  requestId: string;
  bankOperationId?: string | null;
}): Promise<boolean> {
  const existing = await prisma.agencyPayoutRequest.findUnique({
    where: { id: params.requestId },
    include: { agencyOrg: { select: { name: true } } },
  });
  if (!existing || existing.status !== "PENDING") return false;

  const appIds = parseApplicationIds(existing.applicationIdsJson);
  const paidAt = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.agencyPayoutRequest.updateMany({
      where: { id: existing.id, status: "PENDING" },
      data: {
        status: "PAID",
        paidAt,
        ...(params.bankOperationId ? { bankOperationId: params.bankOperationId } : {}),
      },
    });
    if (res.count === 0) return false;

    if (appIds.length > 0) {
      await tx.application.updateMany({
        where: { id: { in: appIds }, payoutStatus: "PROCESSING" },
        data: { payoutStatus: "PAID", paidAt },
      });
    }
    return true;
  });

  if (!updated) return false;

  const admins = await prisma.membership.findMany({
    where: { orgId: existing.agencyOrgId, role: { in: ["OWNER", "ADMIN"] } },
    select: { userId: true },
  });
  await Promise.all(
    admins.map((m) =>
      notify(m.userId, {
        kind: "PAYOUT_SENT",
        title: `💸 Выплата перечислена: ${formatRub(Math.round(existing.netPayoutRub))} ₽`,
        body: [
          `Выплата по заявке ${existing.requestNumber} для «${existing.agencyOrg.name}» (${existing.shiftsCount} смен, ${existing.confirmedHours} ч) проведена${params.bankOperationId ? " и подтверждена выпиской Т-Банка" : ""}.`,
          `Сумма перечисления (за вычетом комиссии сервиса ${existing.commissionPct}%): ${existing.netPayoutRub.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽.`,
        ].join("\n"),
        url: "/agency/finance",
        buttonText: "Открыть финансы",
      }).catch((err) => logNonCriticalError("agency.payout.paidNotify", err)),
    ),
  );

  return true;
}

/**
 * Отменяет неоплаченную заявку на выплату и возвращает смены в статус `READY`.
 */
export async function cancelAgencyPayoutRequest(requestId: string): Promise<boolean> {
  const existing = await prisma.agencyPayoutRequest.findUnique({ where: { id: requestId } });
  if (!existing || existing.status !== "PENDING") return false;
  const appIds = parseApplicationIds(existing.applicationIdsJson);

  return prisma.$transaction(async (tx) => {
    const res = await tx.agencyPayoutRequest.updateMany({
      where: { id: existing.id, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    if (res.count === 0) return false;

    if (appIds.length > 0) {
      await tx.application.updateMany({
        where: { id: { in: appIds }, payoutStatus: "PROCESSING" },
        data: { payoutStatus: "READY" },
      });
    }
    return true;
  });
}
