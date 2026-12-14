/**
 * Client-safe финансовые константы, типы и чистые расчёты.
 * ВАЖНО: Этот файл импортируется из `"use client"` компонентов — НЕ добавлять сюда
 * импорты `@/lib/db`, `@prisma/client`, `./vms` или `./verification`!
 */

/** Единая комиссия Horeca.tech (5%, включая эквайринг) — удерживается с выплат HR-агентств и самозанятых. */
export const PLATFORM_COMMISSION_PCT = 5;
/** Комиссия при пополнении депозита отеля (0% — 100% суммы зачисляется на кошелёк отеля без НДС). */
export const DEPOSIT_TOPUP_COMMISSION_PCT = 0;
/** Ставка налога НПД для самозанятых при расчётах с юрлицами и ИП (6% от полной суммы чека). */
export const WORKER_NPD_TAX_PCT = 6;
/** Ставка НДС (УСН 5%) на агентское вознаграждение платформы (в том числе по расчётной ставке 5/105). */
export const PLATFORM_COMMISSION_VAT_PCT = 5;
/** Алиас для обратной совместимости. */
export const DIRECT_PLATFORM_COMMISSION_PCT = PLATFORM_COMMISSION_PCT;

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
 * Сумма/ставка, которую получают исполнитель или HR-агентство на карту / р/с
 * после удержания единой комиссии платформы (по умолчанию 5%, включая эквайринг).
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
 * Расчёт по агентской модели Horeca.tech (комиссия 5% удерживается при выплате с исполнителя / HR-агентства):
 * - Отель оплачивает и пополняет кошелёк на полную сумму `hotelAmount` (100%, без комиссии при пополнении и без НДС).
 * - Horeca.tech удерживает комиссию `5%` (`platformCommission`, включая эквайринг) при выплате.
 * - Исполнитель (НПД) формирует чек на полную сумму `hotelAmount` (100%), а на карту / СБП получает `providerAmount` (95%).
 * - HR-агентство получает `providerAmount` (95%) за вычетом агентского вознаграждения платформы.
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
 * Прозрачная разбивка дохода и расходов самозанятого по смене:
 * - `grossAmount` — доход (полная сумма смены и сумма чека ФНС «Мой налог», например 1 000 ₽).
 * - `platformCommission` — комиссия платформы 5% (включая эквайринг, например 50 ₽).
 * - `payoutToCard` — к зачислению на карту / СБП (`grossAmount - platformCommission`, например 950 ₽).
 * - `npdTaxAmount` — ориентировочный налог НПД 6% с полной суммы чека (например 60 ₽, оплачивается в «Мой налог»; для ИП без НПД = 0).
 * - `totalExpenses` — сумма комиссии платформы и налога НПД (например 110 ₽).
 * - `netAfterTax` — чистыми после уплаты налога НПД (`payoutToCard - npdTaxAmount`, например 890 ₽).
 */
export function calculateWorkerShiftBreakdown(
  hotelGrossAmount: number,
  commissionPct: number = PLATFORM_COMMISSION_PCT,
  taxStatus: WorkerTaxStatus = "NPD",
): {
  grossAmount: number;
  commissionPct: number;
  platformCommission: number;
  payoutToCard: number;
  taxPct: number;
  npdTaxAmount: number;
  totalExpenses: number;
  netAfterTax: number;
} {
  const split = splitHotelPayment(hotelGrossAmount, commissionPct);
  const taxPct = taxStatus === "IP" ? 0 : WORKER_NPD_TAX_PCT;
  const npdTaxAmount = taxPct > 0 ? roundRub((split.hotelAmount * taxPct) / 100) : 0;
  const totalExpenses = roundRub(split.platformCommission + npdTaxAmount);
  const netAfterTax = roundRub(Math.max(0, split.providerAmount - npdTaxAmount));
  return {
    grossAmount: split.hotelAmount,
    commissionPct: split.commissionPct,
    platformCommission: split.platformCommission,
    payoutToCard: split.providerAmount,
    taxPct,
    npdTaxAmount,
    totalExpenses,
    netAfterTax,
  };
}

/**
 * Разбивка счёта на пополнение кошелька отеля:
 * - При пополнении комиссия = 0% (`DEPOSIT_TOPUP_COMMISSION_PCT`): 100% оплаты зачисляется
 *   на кошелёк отеля как транзитные средства (без НДС).
 * - Если явно передана ненулевая `commissionPct` (например для отчёта агента / расчёта НДС 5/105),
 *   выделяет комиссию и расчётный НДС.
 */
export function calculateDepositInvoiceBreakdown(
  totalAmountRub: number,
  commissionPct: number = DEPOSIT_TOPUP_COMMISSION_PCT,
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
    cleanVat > 0 && split.platformCommission > 0
      ? roundRub((split.platformCommission * cleanVat) / (100 + cleanVat))
      : 0;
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
