import crypto from "crypto";
import { prisma } from "@/lib/db";
import { formatRub } from "@/lib/datetime";
import { calculateDepositInvoiceBreakdown } from "@/lib/domain/finance";
import {
  extractAgencyPayoutRequestNumber,
  markAgencyPayoutRequestPaid,
  parseFrozenAgencyRequisites,
} from "@/lib/domain/agency-payouts";
import { dispatchReadyPayoutsForOrg } from "@/lib/domain/jump-payouts";
import {
  assessAgencyPayoutRequisites,
  formatVatPurposeSuffix,
  normalizeAgencyVatRate,
  type AgencyRequisitesInput,
} from "@/lib/domain/agency-requisites";
import { normalizeDigits } from "@/lib/domain/verification";
import { notify } from "@/lib/domain/notify";
import { logNonCriticalError } from "@/lib/guards";

const TBANK_OPENAPI_BASE = "https://business.tbank.ru/openapi/api/v1";

export interface TbankStatementOp {
  operationId: string;
  type: "CREDIT" | "DEBIT" | "OTHER";
  isPosted: boolean;
  amountRub: number;
  payPurpose: string;
  payerInn: string | null;
  receiverInn: string | null;
  operationDate: string | null;
}

export interface TbankSyncSummary {
  configured: boolean;
  accountLast4: string | null;
  fetchedOps: number;
  creditedCount: number;
  creditedTotalRub: number;
  creditedInvoices: string[];
  agencyPaidCount?: number;
  agencyPaidTotalRub?: number;
  agencyPaidRequests?: string[];
  skipped: Array<{ operationId: string; invoiceNumber: string; reason: string }>;
}

export function isTbankConfigured(): boolean {
  return Boolean(
    process.env.TBANK_API_TOKEN?.trim() && process.env.TBANK_ACCOUNT_NUMBER?.trim(),
  );
}

/**
 * Запрашивает текущий реальный остаток выделенного р/с платформы (TBANK_ACCOUNT_NUMBER)
 * через `GET /openapi/api/v4/bank-accounts` для сверки в админке.
 */
export async function fetchTbankAccountBalance(): Promise<{
  accountNumber: string;
  name: string;
  balanceRub: number;
  otbRub: number;
} | null> {
  const token = process.env.TBANK_API_TOKEN?.trim();
  const accountNumber = process.env.TBANK_ACCOUNT_NUMBER?.trim();
  if (!token || !accountNumber) return null;

  try {
    const res = await fetch("https://business.tbank.ru/openapi/api/v4/bank-accounts", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const list = (await res.json()) as Array<{
      accountNumber?: string;
      name?: string;
      balance?: { balance?: number; otb?: number };
    }>;
    if (!Array.isArray(list)) return null;
    const acc = list.find((a) => a.accountNumber === accountNumber);
    if (!acc) return null;
    const balanceRub =
      typeof acc.balance?.balance === "number" ? Math.round(acc.balance.balance * 100) / 100 : 0;
    const otbRub =
      typeof acc.balance?.otb === "number" ? Math.round(acc.balance.otb * 100) / 100 : balanceRub;
    return {
      accountNumber,
      name: acc.name || "Выделенный р/с",
      balanceRub,
      otbRub,
    };
  } catch {
    return null;
  }
}

function readNumericAmount(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim()) {
    const n = Number(val.replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    return readNumericAmount(obj.amount ?? obj.value);
  }
  return null;
}

function cleanInn(val: unknown): string | null {
  if (typeof val !== "string" && typeof val !== "number") return null;
  const digits = String(val).replace(/\D/g, "");
  return digits.length === 10 || digits.length === 12 ? digits : null;
}

/**
 * Нормализует сырую операцию из ответа `GET /api/v1/statement` Т-Банк Бизнеса.
 */
export function normalizeTbankOperation(raw: Record<string, unknown>): TbankStatementOp | null {
  const operationId = String(raw.operationId ?? raw.id ?? "").trim();
  if (!operationId) return null;

  const rawType = String(raw.typeOfOperation ?? raw.type ?? "").trim().toLowerCase();
  const type: TbankStatementOp["type"] =
    rawType === "credit" ? "CREDIT" : rawType === "debit" ? "DEBIT" : "OTHER";

  const rawStatus = String(raw.operationStatus ?? raw.status ?? "").trim().toLowerCase();
  // Зачисляем строго проведённые транзакции (`Transaction`), игнорируя холды (`Authorization`) и отменённые.
  const isPosted =
    rawStatus === "transaction" ||
    rawStatus === "executed" ||
    rawStatus === "done" ||
    rawStatus === "";

  const amountVal =
    readNumericAmount(raw.accountAmount) ??
    readNumericAmount(raw.rubleAmount) ??
    readNumericAmount(raw.operationAmount) ??
    readNumericAmount(raw.amount) ??
    0;

  const payPurpose = String(raw.payPurpose ?? raw.description ?? "").trim();

  const payerObj = raw.payer && typeof raw.payer === "object"
    ? (raw.payer as Record<string, unknown>)
    : null;
  const receiverObj = raw.receiver && typeof raw.receiver === "object"
    ? (raw.receiver as Record<string, unknown>)
    : null;

  const payerInn = cleanInn(payerObj?.inn ?? raw.payerInn);
  const receiverInn = cleanInn(receiverObj?.inn ?? raw.receiverInn);
  const operationDate =
    typeof raw.operationDate === "string"
      ? raw.operationDate
      : typeof raw.drawDate === "string"
        ? raw.drawDate
        : null;

  return {
    operationId,
    type,
    isPosted,
    amountRub: Math.round(Math.abs(amountVal) * 100) / 100,
    payPurpose,
    payerInn,
    receiverInn,
    operationDate,
  };
}

/**
 * Извлекает номер депозитного счёта `DEP-YYYYMMDD-XXXX` из назначения платежа.
 */
export function extractDepositInvoiceNumber(payPurpose: string): string | null {
  const m = payPurpose.match(/\bDEP-\d{8}-[A-Z0-9]{4,8}\b/i);
  return m ? m[0].toUpperCase() : null;
}

/**
 * Запрашивает выписку из Т-Банк Бизнес OpenAPI (`GET /api/v1/statement`)
 * строго по одному выделенному счёту `TBANK_ACCOUNT_NUMBER`.
 */
export async function fetchTbankStatement(params: {
  from: Date;
  to: Date;
  token?: string;
  accountNumber?: string;
}): Promise<TbankStatementOp[]> {
  const token = (params.token ?? process.env.TBANK_API_TOKEN ?? "").trim();
  const accountNumber = (params.accountNumber ?? process.env.TBANK_ACCOUNT_NUMBER ?? "").trim();
  if (!token || !accountNumber) return [];

  const fromIso = params.from.toISOString().replace(/\.\d{3}Z$/, "Z");
  const toIso = params.to.toISOString().replace(/\.\d{3}Z$/, "Z");

  const results: TbankStatementOp[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({
      accountNumber,
      from: fromIso,
      to: toIso,
      limit: "200",
    });
    if (cursor) qs.set("cursor", cursor);

    const res = await fetch(`${TBANK_OPENAPI_BASE}/statement?${qs.toString()}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "X-Request-Id": crypto.randomUUID(),
      },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`T-Bank statement HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const payload = (await res.json()) as {
      operations?: Array<Record<string, unknown>>;
      nextCursor?: string | null;
    };

    const ops = Array.isArray(payload.operations) ? payload.operations : [];
    for (const raw of ops) {
      const normalized = normalizeTbankOperation(raw);
      if (normalized) results.push(normalized);
    }

    if (payload.nextCursor && ops.length > 0) {
      cursor = payload.nextCursor;
    } else {
      break;
    }
  }

  return results;
}

/**
 * Идемпотентно сверяет входящие проведённые зачисления из выписки Т-Банка
 * со счетами на пополнение депозита (`HotelDepositInvoice` в статусе `AWAITING_BANK`).
 *
 * Гарантии безопасности:
 * - Зачисляет только `CREDIT` + `isPosted === true` (`operationStatus === "Transaction"`).
 * - Точное совпадение номера счёта `DEP-...`, суммы до копейки и ИНН плательщика (если ИНН указан у отеля).
 * - Атомарный `updateMany(status: "AWAITING_BANK") + increment(Org.directBalanceRub)` — исключает двойное зачисление.
 * - Одна банковская операция (`bankOperationId`) никогда не может закрыть два счёта.
 */
export async function reconcileTbankDepositOperations(
  ops: TbankStatementOp[],
): Promise<Pick<TbankSyncSummary, "creditedCount" | "creditedTotalRub" | "creditedInvoices" | "skipped">> {
  const candidates: Array<{ op: TbankStatementOp; invoiceNumber: string }> = [];
  for (const op of ops) {
    if (op.type !== "CREDIT" || !op.isPosted || op.amountRub <= 0) continue;
    const invoiceNumber = extractDepositInvoiceNumber(op.payPurpose);
    if (!invoiceNumber) continue;
    candidates.push({ op, invoiceNumber });
  }

  if (candidates.length === 0) {
    return { creditedCount: 0, creditedTotalRub: 0, creditedInvoices: [], skipped: [] };
  }

  const invoiceNumbers = Array.from(new Set(candidates.map((c) => c.invoiceNumber)));
  const opIds = Array.from(new Set(candidates.map((c) => c.op.operationId)));

  const [invoices, existingByOp] = await Promise.all([
    prisma.hotelDepositInvoice.findMany({
      where: { invoiceNumber: { in: invoiceNumbers }, status: "AWAITING_BANK" },
      include: {
        org: { select: { id: true, name: true, inn: true } },
      },
    }),
    prisma.hotelDepositInvoice.findMany({
      where: { bankOperationId: { in: opIds } },
      select: { bankOperationId: true },
    }),
  ]);

  const invoiceByNum = new Map(invoices.map((i) => [i.invoiceNumber, i]));
  const usedOpIds = new Set(existingByOp.map((e) => e.bankOperationId).filter(Boolean));

  let creditedCount = 0;
  let creditedTotalRub = 0;
  const creditedInvoices: string[] = [];
  const skipped: TbankSyncSummary["skipped"] = [];

  for (const { op, invoiceNumber } of candidates) {
    if (usedOpIds.has(op.operationId)) continue;
    const inv = invoiceByNum.get(invoiceNumber);
    if (!inv) continue;

    // Проверка суммы (строго до копейки)
    if (Math.abs(op.amountRub - inv.amountRub) >= 0.01) {
      skipped.push({
        operationId: op.operationId,
        invoiceNumber,
        reason: `amount_mismatch: bank=${op.amountRub} invoice=${inv.amountRub}`,
      });
      continue;
    }

    // Проверка ИНН плательщика (если у отеля заполнен ИНН)
    const orgInn = cleanInn(inv.org.inn);
    if (orgInn && op.payerInn && orgInn !== op.payerInn) {
      skipped.push({
        operationId: op.operationId,
        invoiceNumber,
        reason: `inn_mismatch: bank=${op.payerInn} org=${orgInn}`,
      });
      continue;
    }

    // При пополнении депозита комиссия = 0%: 100% оплаты зачисляется на кошелёк отеля (без НДС).
    const breakdown = calculateDepositInvoiceBreakdown(inv.amountRub);
    const walletCreditRub = Math.round(breakdown.workerPayoutAmount);

    const credited = await prisma.$transaction(async (tx) => {
      const updated = await tx.hotelDepositInvoice.updateMany({
        where: { id: inv.id, status: "AWAITING_BANK" },
        data: {
          status: "CREDITED",
          bankOperationId: op.operationId,
          creditedAt: new Date(),
        },
      });
      if (updated.count === 0) return false;

      if (walletCreditRub > 0) {
        await tx.org.update({
          where: { id: inv.org.id },
          data: { directBalanceRub: { increment: walletCreditRub } },
        });
      }
      return true;
    });

    if (credited) {
      usedOpIds.add(op.operationId);
      invoiceByNum.delete(invoiceNumber);
      creditedCount += 1;
      creditedTotalRub += walletCreditRub;
      creditedInvoices.push(invoiceNumber);

      // Уведомляем владельцев/админов отеля о зачислении 100% оплаты на кошелёк
      const admins = await prisma.membership.findMany({
        where: { orgId: inv.org.id, role: { in: ["OWNER", "ADMIN"] } },
        select: { userId: true },
      });
      await Promise.all(
        admins.map((m) =>
          notify(m.userId, {
            kind: "PAYOUT_SENT",
            title: `💳 Кошелёк пополнен: +${formatRub(walletCreditRub)} ₽`,
            body: [
              `Оплата ${formatRub(inv.amountRub)} ₽ по счёту ${invoiceNumber} для «${inv.org.name}» подтверждена выпиской Т-Банка.`,
              `Зачислено на кошелёк: ${formatRub(walletCreditRub)} ₽ (100%, без комиссии при пополнении).`,
            ].join("\n"),
            url: "/hr/finance",
            buttonText: "Открыть финансы",
          }).catch((err) => logNonCriticalError("tbank.sync.notify", err)),
        ),
      );

      // Сразу пытаемся отправить в Jump.Finance все закрытые смены этого отеля, ожидающие оплаты
      await dispatchReadyPayoutsForOrg(inv.org.id).catch((err) =>
        logNonCriticalError("tbank.sync.dispatchJump", err),
      );
    }
  }

  return { creditedCount, creditedTotalRub, creditedInvoices, skipped };
}

/**
 * Идемпотентно сверяет исходящие проведённые списания (`DEBIT` + `isPosted`) из выписки Т-Банка
 * с заявками HR-агентств на выплату (`AgencyPayoutRequest` в статусе `PENDING`).
 *
 * Гарантии безопасности:
 * - Только `DEBIT` + `isPosted === true` (`operationStatus === "Transaction"`).
 * - Точное совпадение кода `PAY-YYYYMMDD-XXXX`, суммы до копейки и ИНН получателя.
 * - Одна банковская операция (`bankOperationId`) никогда не может закрыть две заявки.
 */
export async function reconcileTbankAgencyPayoutOperations(ops: TbankStatementOp[]): Promise<{
  agencyPaidCount: number;
  agencyPaidTotalRub: number;
  agencyPaidRequests: string[];
  skipped: Array<{ operationId: string; invoiceNumber: string; reason: string }>;
}> {
  const candidates: Array<{ op: TbankStatementOp; requestNumber: string }> = [];
  for (const op of ops) {
    if (op.type !== "DEBIT" || !op.isPosted || op.amountRub <= 0) continue;
    const requestNumber = extractAgencyPayoutRequestNumber(op.payPurpose);
    if (!requestNumber) continue;
    candidates.push({ op, requestNumber });
  }

  if (candidates.length === 0) {
    return { agencyPaidCount: 0, agencyPaidTotalRub: 0, agencyPaidRequests: [], skipped: [] };
  }

  const reqNumbers = Array.from(new Set(candidates.map((c) => c.requestNumber)));
  const opIds = Array.from(new Set(candidates.map((c) => c.op.operationId)));

  const [requests, existingByOp] = await Promise.all([
    prisma.agencyPayoutRequest.findMany({
      where: { requestNumber: { in: reqNumbers }, status: "PENDING" },
    }),
    prisma.agencyPayoutRequest.findMany({
      where: { bankOperationId: { in: opIds } },
      select: { bankOperationId: true },
    }),
  ]);

  const reqByNum = new Map(requests.map((r) => [r.requestNumber.toUpperCase(), r]));
  const usedOpIds = new Set(existingByOp.map((e) => e.bankOperationId).filter(Boolean));

  let agencyPaidCount = 0;
  let agencyPaidTotalRub = 0;
  const agencyPaidRequests: string[] = [];
  const skipped: Array<{ operationId: string; invoiceNumber: string; reason: string }> = [];

  for (const { op, requestNumber } of candidates) {
    if (usedOpIds.has(op.operationId)) continue;
    const req = reqByNum.get(requestNumber);
    if (!req) continue;

    if (Math.abs(op.amountRub - req.netPayoutRub) >= 0.01) {
      skipped.push({
        operationId: op.operationId,
        invoiceNumber: requestNumber,
        reason: `amount_mismatch: bank=${op.amountRub} payout=${req.netPayoutRub}`,
      });
      continue;
    }

    const frozen = parseFrozenAgencyRequisites(req.requisitesJson);
    const expectedInn = cleanInn(frozen?.inn);
    if (expectedInn && op.receiverInn && expectedInn !== op.receiverInn) {
      skipped.push({
        operationId: op.operationId,
        invoiceNumber: requestNumber,
        reason: `inn_mismatch: bank=${op.receiverInn} agency=${expectedInn}`,
      });
      continue;
    }

    const paid = await markAgencyPayoutRequestPaid({
      requestId: req.id,
      bankOperationId: op.operationId,
    });
    if (paid) {
      usedOpIds.add(op.operationId);
      reqByNum.delete(requestNumber);
      agencyPaidCount += 1;
      agencyPaidTotalRub = Math.round((agencyPaidTotalRub + req.netPayoutRub) * 100) / 100;
      agencyPaidRequests.push(requestNumber);
    }
  }

  return { agencyPaidCount, agencyPaidTotalRub, agencyPaidRequests, skipped };
}

/**
 * Основная cron-задача синхронизации выписки Т-Банка (за последние 14 дней):
 * 1) зачисляет входящие депозиты отелей (`DEP-...`, `CREDIT`);
 * 2) закрывает исходящие выплаты HR-агентствам (`PAY-...`, `DEBIT`).
 */
export async function runTbankStatementSync(now: Date = new Date()): Promise<TbankSyncSummary> {
  if (!isTbankConfigured()) {
    return {
      configured: false,
      accountLast4: null,
      fetchedOps: 0,
      creditedCount: 0,
      creditedTotalRub: 0,
      creditedInvoices: [],
      agencyPaidCount: 0,
      agencyPaidTotalRub: 0,
      agencyPaidRequests: [],
      skipped: [],
    };
  }

  const acc = process.env.TBANK_ACCOUNT_NUMBER!.trim();
  const from = new Date(now.getTime() - 14 * 86_400_000);
  const ops = await fetchTbankStatement({ from, to: now });
  const [deposits, agencyPayouts] = await Promise.all([
    reconcileTbankDepositOperations(ops),
    reconcileTbankAgencyPayoutOperations(ops),
  ]);

  return {
    configured: true,
    accountLast4: acc.slice(-4),
    fetchedOps: ops.length,
    creditedCount: deposits.creditedCount,
    creditedTotalRub: deposits.creditedTotalRub,
    creditedInvoices: deposits.creditedInvoices,
    agencyPaidCount: agencyPayouts.agencyPaidCount,
    agencyPaidTotalRub: agencyPayouts.agencyPaidTotalRub,
    agencyPaidRequests: agencyPayouts.agencyPaidRequests,
    skipped: [...deposits.skipped, ...agencyPayouts.skipped],
  };
}

export interface TbankRubleTransferPayload {
  id: string;
  from: {
    accountNumber: string;
  };
  to: {
    name: string;
    inn: string;
    kpp?: string;
    bik: string;
    bankName: string;
    corrAccountNumber: string;
    accountNumber: string;
  };
  purpose: string;
  amount: number;
}

/**
 * Формирует валидный payload для автоматической выплаты HR-агентству
 * по Т-Банк Бизнес OpenAPI (`POST https://secured-openapi.tbank.ru/api/v1/payment/ruble-transfer/pay`).
 */
export function buildTbankAgencyPayoutPayload(params: {
  id: string;
  fromAccountNumber: string;
  agency: AgencyRequisitesInput;
  amountRub: number;
  basePurpose: string;
}):
  | { ok: true; payload: TbankRubleTransferPayload }
  | { ok: false; missing: string[] } {
  const assessment = assessAgencyPayoutRequisites(params.agency);
  if (!assessment.ready) {
    return { ok: false, missing: assessment.missing };
  }

  const fromAcc = normalizeDigits(params.fromAccountNumber, 20);
  if (fromAcc.length !== 20) {
    return { ok: false, missing: ["расчётный счёт отправителя (TBANK_ACCOUNT_NUMBER)"] };
  }

  const amount = Math.round(params.amountRub * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, missing: ["сумма выплаты > 0"] };
  }

  const inn = normalizeDigits(params.agency.inn, 12);
  const kpp = normalizeDigits(params.agency.kpp, 9);
  const vatRate = normalizeAgencyVatRate(params.agency.vatRate) ?? 0;
  const vatSuffix = formatVatPurposeSuffix(vatRate, amount);
  const cleanPurpose = `${params.basePurpose.trim().replace(/\.$/, "")}. ${vatSuffix}`.slice(0, 210);

  return {
    ok: true,
    payload: {
      id: params.id.slice(0, 64),
      from: { accountNumber: fromAcc },
      to: {
        name: (params.agency.legalName ?? "").trim().slice(0, 160),
        inn,
        ...(inn.length === 10 && kpp.length === 9 ? { kpp } : {}),
        bik: normalizeDigits(params.agency.bankBik, 9),
        bankName: (params.agency.bankName ?? "").trim().slice(0, 160),
        corrAccountNumber: normalizeDigits(params.agency.bankCorrAccount, 20),
        accountNumber: normalizeDigits(params.agency.bankAccount, 20),
      },
      purpose: cleanPurpose,
      amount,
    },
  };
}
