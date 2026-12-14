import { validateRussianInn } from "./verification";
import { billableHoursOf, effectiveHourlyRate, plannedHoursOf } from "./vms";
import {
  PLATFORM_COMMISSION_PCT,
  DEPOSIT_TOPUP_COMMISSION_PCT,
  WORKER_NPD_TAX_PCT,
  PLATFORM_COMMISSION_VAT_PCT,
  DIRECT_PLATFORM_COMMISSION_PCT,
  WORKER_PAYOUT_BANKS,
  roundRub,
  netRateForProvider,
  netAfterCommission,
  grossRateFromProviderNet,
  splitHotelPayment,
  calculateWorkerShiftBreakdown,
  calculateDepositInvoiceBreakdown,
  type WorkerPayoutMethod,
  type WorkerTaxStatus,
} from "./finance-shared";

export {
  PLATFORM_COMMISSION_PCT,
  DEPOSIT_TOPUP_COMMISSION_PCT,
  WORKER_NPD_TAX_PCT,
  PLATFORM_COMMISSION_VAT_PCT,
  DIRECT_PLATFORM_COMMISSION_PCT,
  WORKER_PAYOUT_BANKS,
  roundRub,
  netRateForProvider,
  netAfterCommission,
  grossRateFromProviderNet,
  splitHotelPayment,
  calculateWorkerShiftBreakdown,
  calculateDepositInvoiceBreakdown,
  type WorkerPayoutMethod,
  type WorkerTaxStatus,
};

export interface WorkerPayoutRequisitesInput {
  fullName?: string | null;
  inn?: string | null;
  birthDate?: string | null;
  passportSeries?: string | null;
  passportNumber?: string | null;
  npdStatus?: string | null;
  taxStatus?: string | null;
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

  const nameWords = (input.fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (nameWords.length < 2) {
    missing.push("Фамилия и Имя (полностью, как в паспорте)");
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

  const taxStatus: WorkerTaxStatus =
    input.taxStatus === "IP" ? "IP" : input.taxStatus === "IP_NPD" ? "IP_NPD" : "NPD";

  const method: WorkerPayoutMethod | null =
    taxStatus === "IP"
      ? "BANK_ACCOUNT"
      : input.payoutMethod === "BANK_ACCOUNT"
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
      summary = `${taxStatus === "IP_NPD" ? "ИП НПД · " : ""}СБП · ${input.payoutBankName.trim()} (${input.payoutPhone?.trim()})`;
    }
  } else {
    const accDigits = (input.payoutBankAccount ?? "").replace(/\D/g, "");
    const bikDigits = (input.payoutBankBik ?? "").replace(/\D/g, "");
    if (accDigits.length !== 20) {
      missing.push(taxStatus === "IP" ? "расчётный счёт ИП (20 цифр)" : "расчётный счёт (20 цифр)");
    }
    if (bikDigits.length !== 9) missing.push("БИК банка (9 цифр)");
    if (accDigits.length === 20 && bikDigits.length === 9) {
      summary = `${taxStatus === "IP" ? "ИП · " : taxStatus === "IP_NPD" ? "ИП НПД · " : ""}Р/с •••• ${accDigits.slice(-4)} · БИК ${bikDigits}${input.payoutBankName?.trim() ? ` (${input.payoutBankName.trim()})` : ""}`;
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
 * Определяет статус начисления исполнителя по смене (с разбивкой: доход / комиссия 5% / к выплате на карту):
 * - FROZEN: смена подтверждена (HIRED), но ещё не закрыта супервайзером — сумма заморожена по плану.
 * - AVAILABLE: смена закрыта супервайзером (`actualHours > 0`), доступна к автоматической выплате от Horeca.tech.
 * - PAID: смена оплачена (`payoutStatus === "PAID"`), подтверждено Jump.Finance / банком.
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
    snapshotCommissionPct?: number | null;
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
  grossHourlyRate: number;
  grossAmount: number;
  commissionPct: number;
  platformCommission: number;
  amount: number;
} {
  if (shift.status === "CANCELLED" || app.outcome === "NO_SHOW") {
    return {
      stage: "CANCELLED",
      hours: 0,
      hourlyRate: 0,
      grossHourlyRate: 0,
      grossAmount: 0,
      commissionPct: app.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT,
      platformCommission: 0,
      amount: 0,
    };
  }

  const commissionPct = app.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT;
  const hotelRate = effectiveHourlyRate(app, shift);
  const workerRate = netRateForProvider(hotelRate, commissionPct);
  const isClosedBySupervisor = Boolean(app.supervisorConfirmedAt || app.outcome === "SHOWED");

  if (!isClosedBySupervisor) {
    const planned = plannedHoursOf(shift);
    const gross = hotelRate > 0 ? roundRub(planned * hotelRate) : Math.max(0, shift.payment);
    const split = splitHotelPayment(gross, commissionPct);
    return {
      stage: "FROZEN",
      hours: planned,
      hourlyRate: workerRate,
      grossHourlyRate: hotelRate,
      grossAmount: split.hotelAmount,
      commissionPct: split.commissionPct,
      platformCommission: split.platformCommission,
      amount: split.providerAmount,
    };
  }

  const actualHours = billableHoursOf(app, shift);
  if (actualHours <= 0) {
    return {
      stage: "CANCELLED",
      hours: 0,
      hourlyRate: workerRate,
      grossHourlyRate: hotelRate,
      grossAmount: 0,
      commissionPct,
      platformCommission: 0,
      amount: 0,
    };
  }

  const gross = roundRub(actualHours * hotelRate);
  const split = splitHotelPayment(gross, commissionPct);
  return {
    stage: app.payoutStatus === "PAID" ? "PAID" : "AVAILABLE",
    hours: actualHours,
    hourlyRate: workerRate,
    grossHourlyRate: hotelRate,
    grossAmount: split.hotelAmount,
    commissionPct: split.commissionPct,
    platformCommission: split.platformCommission,
    amount: split.providerAmount,
  };
}
