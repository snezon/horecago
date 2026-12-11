import { validateRussianInn } from "./verification";
import { billableHoursOf, effectiveHourlyRate, plannedHoursOf } from "./vms";

/** Единая комиссия Horeca.tech по агентской оферте (10%) — удерживается из ставки смены для исполнителей и HR-агентств. */
export const PLATFORM_COMMISSION_PCT = 10;
/** Ставка НДС (УСН 5%) на агентское вознаграждение платформы (в том числе по расчётной ставке 5/105). */
export const PLATFORM_COMMISSION_VAT_PCT = 5;
/** Алиас для обратной совместимости. */
export const DIRECT_PLATFORM_COMMISSION_PCT = PLATFORM_COMMISSION_PCT;

/**
 * Разбивка счёта на пополнение кошелька отеля:
 * - Отель оплачивает `totalAmount` (например 1 000 ₽).
 * - `workerPayoutAmount` (90% = 900 ₽) — транзит на выплаты самозанятым (без НДС).
 * - `commissionAmount` (10% = 100 ₽) — агентское вознаграждение, в т.ч. НДС 5% (`commissionVatAmount` = 100 × 5 / 105 = 4,76 ₽).
 */
export function calculateDepositInvoiceBreakdown(
  totalAmountRub: number,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
  vatPct: number = PLATFORM_COMMISSION_VAT_PCT,
): {
  totalAmount: number;
  workerPayoutAmount: number;
  commissionAmount: number;
  commissionWithoutVat: number;
  commissionVatPct: number;
  commissionVatAmount: number;
} {
  const split = splitHotelPayment(totalAmountRub, commissionPct);
  const cleanVat = Number.isFinite(vatPct) && vatPct > 0 ? vatPct : 0;
  const commissionVatAmount =
    cleanVat > 0 ? roundRub((split.platformCommission * cleanVat) / (100 + cleanVat)) : 0;
  const commissionWithoutVat = roundRub(Math.max(0, split.platformCommission - commissionVatAmount));
  return {
    totalAmount: split.hotelAmount,
    workerPayoutAmount: split.providerAmount,
    commissionAmount: split.platformCommission,
    commissionWithoutVat,
    commissionVatPct: cleanVat,
    commissionVatAmount,
  };
}

export type WorkerPayoutMethod = "SBP" | "BANK_ACCOUNT";
export type WorkerTaxStatus = "NPD" | "IP_NPD" | "IP";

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
 * Сумма/ставка, которую видят и получают исполнитель или HR-агентство
 * после удержания единой комиссии платформы (по умолчанию 10%).
 * Округляется до целых рублей для чистого отображения в ленте и карточках.
 */
export function netRateForProvider(
  hotelRateOrPayment: number,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
): number {
  const clean = Math.max(0, Number.isFinite(hotelRateOrPayment) ? hotelRateOrPayment : 0);
  const pct =
    Number.isFinite(commissionPct) && commissionPct >= 0 && commissionPct <= 100
      ? commissionPct
      : PLATFORM_COMMISSION_PCT;
  return Math.round((clean * (100 - pct)) / 100);
}

/**
 * Точный денежный расчёт (до копеек) суммы к выплате исполнителю/агентству
 * из валовой суммы отеля за вычетом комиссии платформы.
 */
export function netAfterCommission(
  hotelGrossAmount: number,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
): number {
  const { providerAmount } = splitHotelPayment(hotelGrossAmount, commissionPct);
  return providerAmount;
}

/**
 * Обратное преобразование: из нетто-ставки, которую указал поставщик (агентство),
 * восстанавливает ставку для отеля (gross) с учётом комиссии платформы.
 * Если поставщик оставил ставку равной `netRateForProvider(shiftHotelRate)` — возвращаем точную ставку отеля без дрейфа округления.
 */
export function grossRateFromProviderNet(
  providerNetRate: number,
  shiftHotelRate?: number | null,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
): number {
  const cleanNet = Math.max(0, Math.round(providerNetRate));
  const pct =
    Number.isFinite(commissionPct) && commissionPct >= 0 && commissionPct < 100
      ? commissionPct
      : PLATFORM_COMMISSION_PCT;
  if (
    typeof shiftHotelRate === "number" &&
    shiftHotelRate > 0 &&
    netRateForProvider(shiftHotelRate, pct) === cleanNet
  ) {
    return Math.round(shiftHotelRate);
  }
  return Math.round((cleanNet * 100) / (100 - pct));
}

/**
 * Расчёт по агентской модели Horeca.tech (комиссия 10% внутри ставки отеля):
 * - Отель платит Horeca.tech ровно `hotelAmount` (100% цены смены, без доплат сверху).
 * - Horeca.tech удерживает агентскую комиссию `10%` (`platformCommission`).
 * - Исполнитель (НПД) или HR-агентство видит и получает `providerAmount` (90% от цены отеля)
 *   и оформляет чек НПД / УПД на эту сумму.
 */
export function splitHotelPayment(
  hotelAmount: number,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
): {
  hotelAmount: number;
  commissionPct: number;
  platformCommission: number;
  providerAmount: number;
} {
  const cleanHotel = roundRub(Math.max(0, hotelAmount));
  const pct =
    Number.isFinite(commissionPct) && commissionPct >= 0 && commissionPct <= 100
      ? commissionPct
      : PLATFORM_COMMISSION_PCT;
  const platformCommission = roundRub((cleanHotel * pct) / 100);
  const providerAmount = roundRub(Math.max(0, cleanHotel - platformCommission));
  return {
    hotelAmount: cleanHotel,
    commissionPct: pct,
    platformCommission,
    providerAmount,
  };
}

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
 * Определяет статус начисления исполнителя по смене (в нетто-сумме за вычетом 10% комиссии Horeca.tech):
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
  amount: number;
} {
  if (shift.status === "CANCELLED" || app.outcome === "NO_SHOW") {
    return { stage: "CANCELLED", hours: 0, hourlyRate: 0, amount: 0 };
  }

  const commissionPct = app.snapshotCommissionPct ?? PLATFORM_COMMISSION_PCT;
  const hotelRate = effectiveHourlyRate(app, shift);
  const workerRate = netRateForProvider(hotelRate, commissionPct);
  const isClosedBySupervisor = Boolean(app.supervisorConfirmedAt || app.outcome === "SHOWED");

  if (!isClosedBySupervisor) {
    const planned = plannedHoursOf(shift);
    const gross = hotelRate > 0 ? roundRub(planned * hotelRate) : Math.max(0, shift.payment);
    const amount = netAfterCommission(gross, commissionPct);
    return { stage: "FROZEN", hours: planned, hourlyRate: workerRate, amount };
  }

  const actualHours = billableHoursOf(app, shift);
  if (actualHours <= 0) {
    return { stage: "CANCELLED", hours: 0, hourlyRate: workerRate, amount: 0 };
  }

  const gross = roundRub(actualHours * hotelRate);
  const amount = netAfterCommission(gross, commissionPct);
  return {
    stage: app.payoutStatus === "PAID" ? "PAID" : "AVAILABLE",
    hours: actualHours,
    hourlyRate: workerRate,
    amount,
  };
}
