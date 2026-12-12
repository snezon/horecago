/**
 * Client-safe финансовые константы, типы и чистые расчёты.
 * ВАЖНО: Этот файл импортируется из `"use client"` компонентов — НЕ добавлять сюда
 * импорты `@/lib/db`, `@prisma/client`, `./vms` или `./verification`!
 */

/** Единая комиссия Horeca.tech по агентской оферте (10%) — удерживается из ставки смены для исполнителей и HR-агентств. */
export const PLATFORM_COMMISSION_PCT = 10;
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
