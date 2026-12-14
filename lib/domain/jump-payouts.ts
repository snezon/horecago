import { prisma } from "@/lib/db";
import { formatRub } from "@/lib/datetime";
import {
  checkWorkerPayoutRequisites,
  netAfterCommission,
  PLATFORM_COMMISSION_PCT,
  type WorkerTaxStatus,
} from "@/lib/domain/finance";
import { billableHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { isJumpConfigured, syncContractorToJump } from "@/lib/domain/jump-finance";
import { notify } from "@/lib/domain/notify";
import { logNonCriticalError } from "@/lib/guards";

export interface JumpPayoutDispatchResult {
  applicationId: string;
  outcome:
    | "DISPATCHED"
    | "PAID"
    | "WAITING_WALLET"
    | "MISSING_REQUISITES"
    | "JUMP_NOT_CONFIGURED"
    | "SKIPPED"
    | "JUMP_ERROR";
  jumpPaymentId?: string;
  amountRub?: number;
  error?: string;
}

export interface JumpSyncSummary {
  configured: boolean;
  polledCount: number;
  paidCount: number;
  failedRefundCount: number;
  dispatchedCount: number;
  errors: Array<{ applicationId: string; error: string }>;
}

function jumpBaseUrl(): string {
  return (process.env.JUMP_API_URL || "https://api.jump.finance/services/openapi").replace(
    /\/+$/,
    "",
  );
}

export function extractJumpBankCommission(item: Record<string, unknown>): number {
  const raw = item.commission_bank ?? item.bank_commission ?? null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw * 100) / 100;
  }
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw.replace(",", "."));
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 100) / 100;
  }
  return 0;
}

/**
 * Разбирает статус платежа из ответа Jump.Finance OpenAPI (учитывает разные форматы:
 * числовой status.id, строковый status.code / status, receipt.url / receipt_url).
 */
export function parseJumpPaymentState(item: Record<string, unknown>): {
  state: "PAID" | "FAILED" | "PROCESSING";
  receiptUrl: string | null;
  errorText: string | null;
} {
  const rawStatus = item.status;
  let statusStr = "";
  let statusId: number | null = null;
  if (typeof rawStatus === "string") {
    statusStr = rawStatus.trim().toLowerCase();
  } else if (typeof rawStatus === "number") {
    statusId = rawStatus;
  } else if (rawStatus && typeof rawStatus === "object") {
    const obj = rawStatus as Record<string, unknown>;
    if (typeof obj.id === "number") statusId = obj.id;
    statusStr = String(obj.code ?? obj.alias ?? obj.slug ?? obj.title ?? obj.name ?? "")
      .trim()
      .toLowerCase();
  }

  const receiptObj =
    item.receipt && typeof item.receipt === "object"
      ? (item.receipt as Record<string, unknown>)
      : null;
  const receiptLinks =
    receiptObj?.links && typeof receiptObj.links === "object"
      ? (receiptObj.links as Record<string, unknown>)
      : null;
  const receiptUrlRaw =
    receiptLinks?.fns_url ??
    receiptLinks?.saved_url ??
    receiptLinks?.temporary_url ??
    receiptObj?.url ??
    receiptObj?.link ??
    item.receipt_url ??
    item.tax_receipt_url ??
    item.fns_receipt_url ??
    item.document_url ??
    null;
  const receiptUrl =
    typeof receiptUrlRaw === "string" && receiptUrlRaw.startsWith("http")
      ? receiptUrlRaw
      : null;

  const isPaid =
    statusId === 1 ||
    [
      "paid",
      "completed",
      "success",
      "succeeded",
      "executed",
      "done",
      "выплачен",
      "оплачен",
      "проведён",
      "проведен",
    ].includes(statusStr) ||
    Boolean(item.is_paid === true || item.paid_at);

  const isFailed =
    statusId === 2 ||
    statusId === 4 ||
    [
      "failed",
      "rejected",
      "cancelled",
      "canceled",
      "error",
      "declined",
      "отклонён",
      "отклонен",
      "отменён",
      "отменен",
      "ошибка",
    ].includes(statusStr);

  const errRaw =
    item.error_message ??
    item.reject_reason ??
    item.fail_reason ??
    item.comment ??
    null;
  const errorText = typeof errRaw === "string" && errRaw.trim() ? errRaw.trim() : null;

  if (isPaid) return { state: "PAID", receiptUrl, errorText: null };
  if (isFailed) return { state: "FAILED", receiptUrl: null, errorText: errorText || "Платёж отклонён Jump.Finance" };
  return { state: "PROCESSING", receiptUrl, errorText: null };
}

function extractJumpErrorMessage(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        title?: string;
        detail?: string;
        fields?: Array<{ field?: string; messages?: string[] }>;
      };
      message?: string;
    };
    const fieldMsgs = (parsed.error?.fields ?? [])
      .flatMap((f) => f.messages ?? [])
      .filter(Boolean);
    if (fieldMsgs.length > 0) return fieldMsgs.join("; ").slice(0, 220);
    if (parsed.error?.detail) return `${parsed.error.detail} (HTTP ${status})`.slice(0, 220);
    if (parsed.message) return `${parsed.message} (HTTP ${status})`.slice(0, 220);
  } catch {
    // non-JSON response
  }
  return `Ошибка Jump.Finance (HTTP ${status})`;
}

const JUMP_REQUISITE_TYPE_PERSON_ACCOUNT = 7;
const JUMP_REQUISITE_TYPE_SBP = 10;
const JUMP_REQUISITE_TYPE_IP_ACCOUNT = 12;

const STATIC_SBP_BANK_ALIASES: Array<{ keywords: string[]; id: number }> = [
  { keywords: ["т-банк", "тбанк", "тинькофф", "tbank", "tinkoff"], id: 100000000004 },
  { keywords: ["сбер", "sber"], id: 100000000111 },
  { keywords: ["альфа", "alfa"], id: 100000000008 },
  { keywords: ["втб", "vtb"], id: 100000000005 },
  { keywords: ["райффайзен", "raiffeisen"], id: 100000000007 },
  { keywords: ["газпром", "gazprom"], id: 100000000001 },
  { keywords: ["точка", "tochka"], id: 100000000065 },
];

let cachedSbpBanks: { fetchedAt: number; items: Array<{ value: number; title: string }> } | null =
  null;

function normalizeBankKey(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
}

export function normalizePhoneForJumpSbp(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) return `+7${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith("7")) return `+${digits}`;
  if (digits.length === 10) return `+7${digits}`;
  return digits ? `+${digits}` : "";
}

export async function resolveJumpSbpBankId(
  bankName: string | null | undefined,
  baseUrl: string,
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<number | null> {
  const norm = normalizeBankKey(bankName ?? "");
  if (!norm) return null;

  for (const alias of STATIC_SBP_BANK_ALIASES) {
    if (alias.keywords.some((kw) => norm.includes(kw))) {
      return alias.id;
    }
  }

  const now = Date.now();
  if (!cachedSbpBanks || now - cachedSbpBanks.fetchedAt > 6 * 3_600_000) {
    try {
      const res = await fetchFn(`${baseUrl}/dictionaries`, {
        method: "GET",
        headers: { "Client-Key": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          sbp_banks?: { options?: Array<{ value?: number; title?: string }> };
        };
        const options = Array.isArray(data.sbp_banks?.options) ? data.sbp_banks!.options : [];
        cachedSbpBanks = {
          fetchedAt: now,
          items: options
            .filter((o) => typeof o.value === "number" && typeof o.title === "string")
            .map((o) => ({ value: o.value as number, title: o.title as string })),
        };
      }
    } catch {
      // ignore dictionary fetch failure, fallback below
    }
  }

  const list = cachedSbpBanks?.items ?? [];
  const exact = list.find((b) => normalizeBankKey(b.title) === norm);
  if (exact) return exact.value;
  const partial = list.find((b) => {
    const bt = normalizeBankKey(b.title);
    return bt.includes(norm) || norm.includes(bt);
  });
  return partial?.value ?? null;
}

async function resolveDefaultJumpBalanceId(
  baseUrl: string,
  apiKey: string,
): Promise<number | null> {
  const fromEnv = Number(process.env.JUMP_BALANCE_ID ?? 0);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  try {
    const res = await fetch(`${baseUrl}/balances`, {
      method: "GET",
      headers: { "Client-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      items?: Array<{ id?: number | string; amount?: number; is_default?: boolean }>;
    };
    const items = Array.isArray(data.items) ? data.items : [];
    const chosen = items.find((b) => b.is_default) ?? items[0];
    const id = Number(chosen?.id ?? 0);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export type JumpWithholdingMode = "net" | "cabinet";

/**
 * Режим передачи суммы в Jump.Finance (`POST /services/openapi/payments`):
 * - `"cabinet"`: в кабинете Jump.Finance настроено постоянное «Удержание с Исполнителя» 5% —
 *   передаём полную сумму смены (`hotelGrossRub`, напр. 1 000 ₽): Jump формирует чек НПД на 1 000 ₽,
 *   удерживает 5% (50 ₽) и перечисляет исполнителю 950 ₽.
 * - `"net"` (безопасный режим по умолчанию до включения удержания в кабинете Jump):
 *   передаём нетто-сумму к зачислению на карту (`workerNetRub`, напр. 950 ₽), чтобы
 *   исключить случайную переплату 100% до активации правила удержания в Jump.
 */
export function resolveJumpWithholdingMode(override?: JumpWithholdingMode): JumpWithholdingMode {
  if (override === "cabinet" || override === "net") return override;
  const raw = process.env.JUMP_WITHHOLDING_MODE?.trim().toLowerCase();
  return raw === "cabinet" ? "cabinet" : "net";
}

/**
 * Автоматически отправляет выплату по закрытой смене прямого исполнителя (самозанятый / ИП)
 * в Jump.Finance, списывая полную сумму смены (100%) из кошелька отеля (`Org.directBalanceRub`).
 *
 * Гарантии безопасности:
 * - Атомарное списание кошелька + переход `READY → PROCESSING` в одной транзакции (нельзя выплатить дважды).
 * - При отказе / ошибке Jump.Finance кошелёк отеля атомарно возвращается к исходному балансу,
 *   заявка откатывается в `READY`, а понятная причина сохраняется в `payoutError`.
 */
export async function dispatchJumpPayoutForApplication(
  applicationId: string,
  deps?: {
    fetchImpl?: typeof fetch;
    syncContractor?: typeof syncContractorToJump;
    withholdingMode?: JumpWithholdingMode;
  },
): Promise<JumpPayoutDispatchResult> {
  const fetchFn = deps?.fetchImpl ?? fetch;
  const syncContractorFn = deps?.syncContractor ?? syncContractorToJump;
  const withholdingMode = resolveJumpWithholdingMode(deps?.withholdingMode);

  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: {
        include: {
          position: true,
          org: { select: { id: true, name: true, directBalanceRub: true } },
        },
      },
      worker: { include: { workerProfile: true } },
    },
  });

  if (
    !app ||
    app.agencyId !== null ||
    app.status !== "HIRED" ||
    app.outcome === "NO_SHOW" ||
    (!app.supervisorConfirmedAt && app.outcome !== "SHOWED") ||
    app.shift.status === "CANCELLED" ||
    !app.shift.org
  ) {
    return { applicationId, outcome: "SKIPPED" };
  }

  if (app.payoutStatus === "PAID") {
    return { applicationId, outcome: "PAID", jumpPaymentId: app.jumpPaymentId ?? undefined };
  }
  if (app.payoutStatus === "PROCESSING") {
    return { applicationId, outcome: "SKIPPED", jumpPaymentId: app.jumpPaymentId ?? undefined };
  }

  const hours = billableHoursOf(app, app.shift);
  const hotelRate = effectiveHourlyRate(app, app.shift);
  const commissionPct = app.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT;
  // Отель пополняет кошелёк на 100% (0% при пополнении), поэтому при выплате списываем с кошелька полную сумму смены (100%),
  // а исполнителю к зачислению на карту идёт сумма за вычетом комиссии платформы (5%).
  const hotelGrossRub = Math.round(hours * hotelRate);
  const workerNetRub = Math.round(netAfterCommission(hours * hotelRate, commissionPct));
  const jumpRequestAmountRub = withholdingMode === "cabinet" ? hotelGrossRub : workerNetRub;
  if (hours <= 0 || hotelGrossRub <= 0 || workerNetRub <= 0) {
    return { applicationId, outcome: "SKIPPED" };
  }

  const wp = app.worker.workerProfile;
  const taxStatus: WorkerTaxStatus =
    wp?.taxStatus === "IP" ? "IP" : wp?.taxStatus === "IP_NPD" ? "IP_NPD" : "NPD";
  const reqCheck = checkWorkerPayoutRequisites({
    fullName: app.worker.name,
    inn: wp?.inn,
    birthDate: wp?.birthDate,
    passportSeries: wp?.passportSeries,
    passportNumber: wp?.passportNumber,
    npdStatus: wp?.npdStatus,
    taxStatus,
    payoutMethod: wp?.payoutMethod,
    payoutPhone: wp?.payoutPhone,
    payoutBankName: wp?.payoutBankName,
    payoutBankAccount: wp?.payoutBankAccount,
    payoutBankBik: wp?.payoutBankBik,
  });

  if (!reqCheck.ready) {
    const errMsg = `Исполнитель не заполнил реквизиты Jump: ${reqCheck.missing.join(", ")}`;
    await prisma.application.updateMany({
      where: { id: app.id, payoutStatus: { in: ["PENDING", "READY"] } },
      data: { payoutStatus: "READY", payoutError: errMsg },
    });
    return { applicationId, outcome: "MISSING_REQUISITES", error: errMsg };
  }

  if (!isJumpConfigured() && !deps?.fetchImpl) {
    return { applicationId, outcome: "JUMP_NOT_CONFIGURED" };
  }

  // Атомарно проверяем баланс кошелька отеля (полная сумма смены 100%), резервируем сумму и переводим смену в PROCESSING
  const orgId = app.shift.org.id;
  const claimed = await prisma.$transaction(async (tx) => {
    const orgRow = await tx.org.findUnique({
      where: { id: orgId },
      select: { directBalanceRub: true },
    });
    if (!orgRow || orgRow.directBalanceRub < hotelGrossRub) {
      await tx.application.updateMany({
        where: { id: app.id, payoutStatus: { in: ["PENDING", "READY"] } },
        data: {
          payoutStatus: "READY",
          payoutError: `Ожидает пополнения кошелька отеля (нужно ${formatRub(hotelGrossRub)} ₽)`,
        },
      });
      return { ok: false as const, balance: orgRow?.directBalanceRub ?? 0 };
    }

    const updatedApp = await tx.application.updateMany({
      where: {
        id: app.id,
        payoutStatus: { in: ["PENDING", "READY"] },
      },
      data: {
        payoutStatus: "PROCESSING",
        hotelWalletChargedRub: hotelGrossRub,
        payoutError: null,
      },
    });
    if (updatedApp.count === 0) {
      return { ok: false as const, alreadyTaken: true as const };
    }

    await tx.org.update({
      where: { id: orgId },
      data: { directBalanceRub: { decrement: hotelGrossRub } },
    });

    return { ok: true as const };
  });

  if (!claimed.ok) {
    if ("alreadyTaken" in claimed) return { applicationId, outcome: "SKIPPED" };
    return {
      applicationId,
      outcome: "WAITING_WALLET",
      amountRub: hotelGrossRub,
      error: `Недостаточно средств на кошельке отеля (${formatRub(claimed.balance)} ₽ < ${formatRub(hotelGrossRub)} ₽)`,
    };
  }

  const refundWallet = async (reason: string) => {
    await prisma.$transaction(async (tx) => {
      const reverted = await tx.application.updateMany({
        where: { id: app.id, payoutStatus: "PROCESSING", hotelWalletChargedRub: hotelGrossRub },
        data: {
          payoutStatus: "READY",
          hotelWalletChargedRub: 0,
          jumpPaymentId: null,
          payoutError: reason.slice(0, 240),
        },
      });
      if (reverted.count > 0) {
        await tx.org.update({
          where: { id: orgId },
          data: { directBalanceRub: { increment: hotelGrossRub } },
        });
      }
    });
  };

  try {
    // 1. Гарантируем, что исполнитель создан в Jump.Finance с правильным статусом (НПД / ИП)
    let contractorId = wp?.jumpContractorId ?? null;
    if (!contractorId) {
      const syncRes = await syncContractorFn({
        fullName: app.worker.name || app.worker.email,
        phone: wp?.payoutPhone || app.worker.phone || "",
        inn: wp?.inn || "",
        taxStatus,
        birthDate: wp?.birthDate,
        passportSeries: wp?.passportSeries,
        passportNumber: wp?.passportNumber,
        homeAddress: wp?.homeAddress,
      });
      if (!syncRes.ok || !syncRes.contractorId) {
        await refundWallet(syncRes.message || "Не удалось зарегистрировать исполнителя в Jump.Finance");
        return { applicationId, outcome: "JUMP_ERROR", error: syncRes.message };
      }
      contractorId = syncRes.contractorId;
      await prisma.workerProfile.update({
        where: { userId: app.workerId },
        data: {
          jumpContractorId: contractorId,
          ...(syncRes.npdStatus !== "UNKNOWN" ? { npdStatus: syncRes.npdStatus } : {}),
        },
      });
    }

    const apiKey = (process.env.JUMP_API_KEY || "").trim();
    const baseUrl = jumpBaseUrl();
    const balanceId = deps?.fetchImpl ? null : await resolveDefaultJumpBalanceId(baseUrl, apiKey);

    const method = taxStatus === "IP" || wp?.payoutMethod === "BANK_ACCOUNT" ? "BANK_ACCOUNT" : "SBP";
    const serviceName = `Услуги персонала: ${app.shift.position.name} (${hours} ч)`;
    const purpose = `Оплата смены «${app.shift.title}» (${hours} ч) по договору-оферте`;

    let requisitePayload: Record<string, unknown>;
    if (method === "BANK_ACCOUNT") {
      const accDigits = (wp?.payoutBankAccount ?? "").replace(/\D/g, "");
      const bikDigits = (wp?.payoutBankBik ?? "").replace(/\D/g, "");
      const innDigits = (wp?.inn ?? "").replace(/\D/g, "");
      if (taxStatus === "IP") {
        requisitePayload = {
          type_id: JUMP_REQUISITE_TYPE_IP_ACCOUNT,
          account_number: accDigits,
          bik: bikDigits,
          inn: innDigits,
        };
      } else {
        const nameParts = (app.worker.name ?? "").trim().split(/\s+/).filter(Boolean);
        requisitePayload = {
          type_id: JUMP_REQUISITE_TYPE_PERSON_ACCOUNT,
          account_number: accDigits,
          bik: bikDigits,
          inn: innDigits,
          last_name: nameParts[0] || "",
          first_name: nameParts[1] || "",
          middle_name: nameParts[2] || "",
        };
      }
    } else {
      const sbpPhone = normalizePhoneForJumpSbp(wp?.payoutPhone || app.worker.phone);
      const sbpBankId = await resolveJumpSbpBankId(wp?.payoutBankName, baseUrl, apiKey, fetchFn);
      if (!sbpBankId) {
        const msg = `Не найден банк СБП «${wp?.payoutBankName || "не указан"}» в справочнике Jump.Finance`;
        await refundWallet(msg);
        return { applicationId, outcome: "JUMP_ERROR", error: msg };
      }
      requisitePayload = {
        type_id: JUMP_REQUISITE_TYPE_SBP,
        account_number: sbpPhone,
        sbp_bank_id: sbpBankId,
      };
    }

    const paymentBody: Record<string, unknown> = {
      contractor_id: Number(contractorId) || contractorId,
      amount: jumpRequestAmountRub,
      customer_payment_id: app.id,
      purpose,
      service_name: serviceName,
      ...(balanceId ? { balance_id: balanceId } : {}),
      ...(wp?.jumpRequisiteId
        ? { requisite_id: Number(wp.jumpRequisiteId) || wp.jumpRequisiteId }
        : { requisite: requisitePayload }),
    };

    const res = await fetchFn(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Client-Key": apiKey,
        Accept: "application/json",
      },
      body: JSON.stringify(paymentBody),
      signal: AbortSignal.timeout(15_000),
    });

    const rawText = await res.text().catch(() => "");
    if (!res.ok) {
      const msg = extractJumpErrorMessage(res.status, rawText);
      await refundWallet(msg);
      return { applicationId, outcome: "JUMP_ERROR", error: msg };
    }

    const data = (rawText ? JSON.parse(rawText) : {}) as {
      item?: Record<string, unknown>;
      id?: string | number;
    };
    const item = data.item ?? (data as Record<string, unknown>);
    const jumpPaymentId = String(item.id ?? data.id ?? "").trim();
    if (!jumpPaymentId) {
      await refundWallet("Jump.Finance не вернул ID платежа");
      return { applicationId, outcome: "JUMP_ERROR", error: "Jump.Finance не вернул ID платежа" };
    }

    const parsedState = parseJumpPaymentState(item);
    const bankCommissionRub = extractJumpBankCommission(item);
    if (parsedState.state === "PAID") {
      await prisma.application.update({
        where: { id: app.id },
        data: {
          jumpPaymentId,
          payoutStatus: "PAID",
          paidAt: new Date(),
          jumpReceiptUrl: parsedState.receiptUrl,
          ...(bankCommissionRub > 0 ? { jumpBankCommissionRub: bankCommissionRub } : {}),
          payoutError: null,
        },
      });
      await notifyWorkerPaid(app.workerId, app.shift.title, hours, workerNetRub, parsedState.receiptUrl);
      return { applicationId, outcome: "PAID", jumpPaymentId, amountRub: workerNetRub };
    }

    await prisma.application.update({
      where: { id: app.id },
      data: {
        jumpPaymentId,
        payoutStatus: "PROCESSING",
        ...(bankCommissionRub > 0 ? { jumpBankCommissionRub: bankCommissionRub } : {}),
        payoutError: null,
      },
    });
    return { applicationId, outcome: "DISPATCHED", jumpPaymentId, amountRub: workerNetRub };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Ошибка сети Jump.Finance";
    await refundWallet(msg);
    return { applicationId, outcome: "JUMP_ERROR", error: msg };
  }
}

async function notifyWorkerPaid(
  workerId: string,
  shiftTitle: string,
  hours: number,
  amountRub: number,
  receiptUrl: string | null,
) {
  await notify(workerId, {
    kind: "PAYOUT_SENT",
    title: `💸 Выплата зачислена: ${formatRub(amountRub)} ₽`,
    body: [
      `Выплата за смену «${shiftTitle}» (${hours} ч) подтверждена Jump.Finance.`,
      `Сумма к зачислению: ${formatRub(amountRub)} ₽.`,
      receiptUrl ? `Чек / Акт: ${receiptUrl}` : "Чек НПД / акт доступен в разделе «Мои финансы».",
    ].join("\n"),
    url: "/finance",
    buttonText: "Открыть финансы",
  }).catch((err) => logNonCriticalError("jump.payout.notify", err));
}

/**
 * Запускает автовыплаты по всем закрытым сменам прямых исполнителей конкретного отеля,
 * если на кошельке отеля появились средства.
 */
export async function dispatchReadyPayoutsForOrg(
  orgId: string,
  deps?: { fetchImpl?: typeof fetch; syncContractor?: typeof syncContractorToJump },
): Promise<JumpPayoutDispatchResult[]> {
  const readyApps = await prisma.application.findMany({
    where: {
      agencyId: null,
      status: "HIRED",
      payoutStatus: { in: ["PENDING", "READY"] },
      outcome: { not: "NO_SHOW" },
      OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
      shift: { orgId, status: { not: "CANCELLED" } },
    },
    orderBy: { supervisorConfirmedAt: "asc" },
    select: { id: true },
    take: 50,
  });

  const results: JumpPayoutDispatchResult[] = [];
  for (const a of readyApps) {
    const r = await dispatchJumpPayoutForApplication(a.id, deps);
    results.push(r);
    if (r.outcome === "WAITING_WALLET") break;
  }
  return results;
}

/**
 * 2-минутная cron-задача синхронизации Jump.Finance (работает полностью без вебхуков):
 * 1) Опрашивает статус всех выплат в `PROCESSING` (`GET /services/openapi/payments/{id}`),
 *    переводит подтверждённые в `PAID` (+ сохраняет ссылку на чек/акт) и откатывает отклонённые.
 * 2) Автоматически отправляет в Jump закрытые `READY` смены у отелей с положительным балансом кошелька.
 */
export async function runJumpPayoutSync(deps?: {
  fetchImpl?: typeof fetch;
  syncContractor?: typeof syncContractorToJump;
}): Promise<JumpSyncSummary> {
  if (!isJumpConfigured() && !deps?.fetchImpl) {
    return {
      configured: false,
      polledCount: 0,
      paidCount: 0,
      failedRefundCount: 0,
      dispatchedCount: 0,
      errors: [],
    };
  }

  const fetchFn = deps?.fetchImpl ?? fetch;
  const apiKey = (process.env.JUMP_API_KEY || "").trim();
  const baseUrl = jumpBaseUrl();

  let polledCount = 0;
  let paidCount = 0;
  let failedRefundCount = 0;
  let dispatchedCount = 0;
  const errors: JumpSyncSummary["errors"] = [];

  // 1. Опрос всех выплат в статусе PROCESSING
  const processingApps = await prisma.application.findMany({
    where: {
      payoutStatus: "PROCESSING",
      jumpPaymentId: { not: null },
    },
    include: {
      shift: { select: { id: true, title: true, orgId: true, kind: true, shiftStart: true, shiftEnd: true, workHoursPerDay: true, hourlyRate: true, payment: true } },
    },
    take: 100,
  });

  for (const app of processingApps) {
    if (!app.jumpPaymentId) continue;
    polledCount += 1;
    try {
      const res = await fetchFn(
        `${baseUrl}/payments/${encodeURIComponent(app.jumpPaymentId)}`,
        {
          method: "GET",
          headers: { "Client-Key": apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
          cache: "no-store",
        },
      );
      if (!res.ok) {
        errors.push({ applicationId: app.id, error: `Jump GET HTTP ${res.status}` });
        continue;
      }
      const data = (await res.json()) as { item?: Record<string, unknown> };
      const item = data.item ?? (data as Record<string, unknown>);
      const parsed = parseJumpPaymentState(item);
      const bankCommissionRub = extractJumpBankCommission(item);

      if (parsed.state === "PAID") {
        const updated = await prisma.application.updateMany({
          where: { id: app.id, payoutStatus: "PROCESSING" },
          data: {
            payoutStatus: "PAID",
            paidAt: new Date(),
            jumpReceiptUrl: parsed.receiptUrl,
            ...(bankCommissionRub > 0 ? { jumpBankCommissionRub: bankCommissionRub } : {}),
            payoutError: null,
          },
        });
        if (updated.count > 0) {
          paidCount += 1;
          const hours = billableHoursOf(app, app.shift);
          const amountRub = Math.round(
            netAfterCommission(
              hours * effectiveHourlyRate(app, app.shift),
              app.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT,
            ),
          );
          await notifyWorkerPaid(app.workerId, app.shift.title, hours, amountRub, parsed.receiptUrl);
        }
      } else if (parsed.state === "FAILED") {
        const refunded = await prisma.$transaction(async (tx) => {
          const reverted = await tx.application.updateMany({
            where: { id: app.id, payoutStatus: "PROCESSING" },
            data: {
              payoutStatus: "READY",
              jumpPaymentId: null,
              hotelWalletChargedRub: 0,
              payoutError: parsed.errorText || "Платёж отклонён Jump.Finance",
            },
          });
          if (reverted.count > 0 && app.hotelWalletChargedRub > 0 && app.shift.orgId) {
            await tx.org.update({
              where: { id: app.shift.orgId },
              data: { directBalanceRub: { increment: app.hotelWalletChargedRub } },
            });
            return true;
          }
          return reverted.count > 0;
        });
        if (refunded) failedRefundCount += 1;
      }
    } catch (e) {
      errors.push({
        applicationId: app.id,
        error: e instanceof Error ? e.message : "Jump polling error",
      });
    }
  }

  // 2. Автоотправка готовых смен у отелей с положительным кошельком
  const fundedOrgs = await prisma.org.findMany({
    where: { type: "CLIENT", directBalanceRub: { gt: 0 } },
    select: { id: true },
    take: 100,
  });

  for (const org of fundedOrgs) {
    const resList = await dispatchReadyPayoutsForOrg(org.id, deps);
    for (const r of resList) {
      if (r.outcome === "DISPATCHED") dispatchedCount += 1;
      else if (r.outcome === "PAID") paidCount += 1;
      else if (r.outcome === "JUMP_ERROR" && r.error) {
        errors.push({ applicationId: r.applicationId, error: r.error });
      }
    }
  }

  return {
    configured: true,
    polledCount,
    paidCount,
    failedRefundCount,
    dispatchedCount,
    errors,
  };
}
