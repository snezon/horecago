import { validateRussianInn } from "./verification";
import { billableHoursOf, effectiveHourlyRate, plannedHoursOf } from "./vms";

/** Модель 1: комиссия платформы 10% сверху с отеля по самостоятельным исполнителям (НПД). */
export const DIRECT_PLATFORM_COMMISSION_PCT = 10;

export type WorkerPayoutMethod = "SBP" | "BANK_ACCOUNT";

export const WORKER_PAYOUT_BANKS = [
  "Т-Банк (Тинькофф)",
  "Сбербанк",
  "Альфа-Банк",
  "ВТБ",
  "Газпромбанк",
  "Райффайзенбанк",
  "Озон Банк",
  "Яндекс Банк",
  "Совкомбанк",
  "МТС Банк",
  "ПСБ",
  "Почта Банк",
  "Другой банк",
] as const;

export function roundRub(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Расчёт по Модели 1 (самостоятельный исполнитель НПД):
 * - Исполнитель получает 100% ставки (чек НПД на ИНН отеля на всю сумму `workerAmount`).
 * - Платформа выставляет отелю УПД / Акт на комиссию `10%` сверху (`platformCommission`).
 * - Итого с р/с отеля = `workerAmount + platformCommission`.
 */
export function calculateDirectModel1(
  workerAmount: number,
  commissionPct: number = DIRECT_PLATFORM_COMMISSION_PCT,
): {
  workerAmount: number;
  commissionPct: number;
  platformCommission: number;
  hotelTotal: number;
} {
  const cleanWorker = roundRub(Math.max(0, workerAmount));
  const pct = Number.isFinite(commissionPct) && commissionPct >= 0 ? commissionPct : DIRECT_PLATFORM_COMMISSION_PCT;
  const platformCommission = roundRub((cleanWorker * pct) / 100);
  const hotelTotal = roundRub(cleanWorker + platformCommission);
  return {
    workerAmount: cleanWorker,
    commissionPct: pct,
    platformCommission,
    hotelTotal,
  };
}

export interface WorkerPayoutRequisitesInput {
  fullName?: string | null;
  inn?: string | null;
  birthDate?: string | null;
  passportSeries?: string | null;
  passportNumber?: string | null;
  npdStatus?: string | null;
  payoutMethod?: string | null;
  payoutPhone?: string | null;
  payoutBankName?: string | null;
  payoutBankAccount?: string | null;
  payoutBankBik?: string | null;
}

export interface PayoutRequisitesCheck {
  ready: boolean;
  missing: string[];
  summary: string | null;
}

/**
 * Проверяет, заполнены ли у исполнителя все обязательные данные для выплаты через Jump.Finance.
 */
export function checkWorkerPayoutRequisites(
  input: WorkerPayoutRequisitesInput,
): PayoutRequisitesCheck {
  const missing: string[] = [];

  if (!input.fullName || input.fullName.trim().length < 2) {
    missing.push("ФИО");
  }
  const innDigits = (input.inn ?? "").replace(/\D/g, "");
  if (innDigits.length !== 12 || !validateRussianInn(innDigits)) {
    missing.push("ИНН (12 цифр)");
  }
  if (!input.birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate.trim())) {
    missing.push("дата рождения");
  }
  const passSer = (input.passportSeries ?? "").replace(/\D/g, "");
  const passNum = (input.passportNumber ?? "").replace(/\D/g, "");
  if (passSer.length !== 4 || passNum.length !== 6) {
    missing.push("серия и номер паспорта");
  }

  const method: WorkerPayoutMethod | null =
    input.payoutMethod === "BANK_ACCOUNT"
      ? "BANK_ACCOUNT"
      : input.payoutMethod === "SBP"
        ? "SBP"
        : null;

  let summary: string | null = null;
  if (!method) {
    missing.push("способ получения выплаты (СБП или р/с)");
  } else if (method === "SBP") {
    const phoneDigits = (input.payoutPhone ?? "").replace(/\D/g, "");
    if (phoneDigits.length < 10) missing.push("телефон для СБП");
    if (!input.payoutBankName?.trim()) missing.push("банк для СБП");
    if (phoneDigits.length >= 10 && input.payoutBankName?.trim()) {
      summary = `СБП · ${input.payoutBankName.trim()} (${input.payoutPhone?.trim()})`;
    }
  } else {
    const accDigits = (input.payoutBankAccount ?? "").replace(/\D/g, "");
    const bikDigits = (input.payoutBankBik ?? "").replace(/\D/g, "");
    if (accDigits.length !== 20) missing.push("расчётный счёт (20 цифр)");
    if (bikDigits.length !== 9) missing.push("БИК банка (9 цифр)");
    if (accDigits.length === 20 && bikDigits.length === 9) {
      summary = `Р/с •••• ${accDigits.slice(-4)} · БИК ${bikDigits}${input.payoutBankName?.trim() ? ` (${input.payoutBankName.trim()})` : ""}`;
    }
  }

  return {
    ready: missing.length === 0,
    missing,
    summary,
  };
}

export type WorkerEarningStage = "FROZEN" | "AVAILABLE" | "PAID" | "CANCELLED";

/**
 * Определяет статус начисления исполнителя по смене:
 * - FROZEN: смена подтверждена (HIRED), но ещё не закрыта супервайзером — сумма заморожена по плану.
 * - AVAILABLE: смена закрыта супервайзером (`actualHours > 0`), доступна к выплате (ждёт оплату от отеля).
 * - PAID: смена оплачена (`payoutStatus === "PAID"`).
 * - CANCELLED: смена отменена или невыход (`NO_SHOW` / 0 часов).
 */
export function classifyWorkerEarning(
  app: {
    status: string;
    outcome: string | null;
    actualMinutes: number | null;
    supervisorConfirmedAt: Date | null;
    payoutStatus: string;
    quotedHourlyRate: number | null;
    snapshotHourlyRate?: number | null;
  },
  shift: {
    status: string;
    kind: string;
    shiftStart: Date;
    shiftEnd: Date;
    workHoursPerDay: number | null;
    hourlyRate: number | null;
    payment: number;
  },
): {
  stage: WorkerEarningStage;
  hours: number;
  hourlyRate: number;
  amount: number;
} {
  if (shift.status === "CANCELLED" || app.outcome === "NO_SHOW") {
    return { stage: "CANCELLED", hours: 0, hourlyRate: 0, amount: 0 };
  }

  const rate = effectiveHourlyRate(app, shift);
  const isClosedBySupervisor = Boolean(app.supervisorConfirmedAt || app.outcome === "SHOWED");

  if (!isClosedBySupervisor) {
    const planned = plannedHoursOf(shift);
    const amount = rate > 0 ? roundRub(planned * rate) : Math.max(0, shift.payment);
    return { stage: "FROZEN", hours: planned, hourlyRate: rate, amount };
  }

  const actualHours = billableHoursOf(app, shift);
  if (actualHours <= 0) {
    return { stage: "CANCELLED", hours: 0, hourlyRate: rate, amount: 0 };
  }

  const amount = roundRub(actualHours * rate);
  return {
    stage: app.payoutStatus === "PAID" ? "PAID" : "AVAILABLE",
    hours: actualHours,
    hourlyRate: rate,
    amount,
  };
}
