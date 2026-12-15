export const ALLOWED_AGENCY_VAT_RATES = [0, 5, 7, 20, 22] as const;
export type AgencyVatRate = (typeof ALLOWED_AGENCY_VAT_RATES)[number];

function normalizeDigits(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? "").replace(/\D/g, "").slice(0, maxLen);
}

function validateRussianPersonInn(digits: string): boolean {
  if (digits.length !== 12 || /^0+$/.test(digits)) return false;
  const w11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const w12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const c11 =
    (w11.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;
  const c12 =
    (w12.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;
  return c11 === Number(digits[10]) && c12 === Number(digits[11]);
}

export interface AgencyRequisitesInput {
  legalName?: string | null;
  inn?: string | null;
  kpp?: string | null;
  bankAccount?: string | null;
  bankBik?: string | null;
  bankName?: string | null;
  bankCorrAccount?: string | null;
  vatRate?: number | null;
}

export interface AgencyRequisitesAssessment {
  ready: boolean;
  missing: string[];
  summary: string | null;
}

/**
 * Проверка контрольных цифр российского ИНН юрлица (10 цифр) или ИП (12 цифр)
 * по официальному алгоритму ФНС РФ.
 */
export function validateRussianOrgInn(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (/^0+$/.test(digits)) return false;
  if (digits.length === 12) return validateRussianPersonInn(digits);
  if (digits.length !== 10) return false;

  const weights = [2, 4, 10, 3, 5, 9, 4, 6, 8];
  const control =
    (weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;
  return control === Number(digits[9]);
}

export function validateRussianKpp(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  return /^\d{9}$/.test(digits) && !/^0+$/.test(digits);
}

export function validateRussianBik(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  return /^04\d{7}$/.test(digits);
}

export function validateRussianBankAccount(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  return /^\d{20}$/.test(digits) && !/^0+$/.test(digits);
}

export function validateRussianCorrAccount(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  return /^30101\d{15}$/.test(digits);
}

export function normalizeAgencyVatRate(raw: unknown): AgencyVatRate | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (ALLOWED_AGENCY_VAT_RATES.includes(n as AgencyVatRate)) {
    return n as AgencyVatRate;
  }
  return null;
}

/**
 * Проверяет полноту реквизитов HR-агентства, необходимых для автоматических
 * выплат по сменам через Т-Банк Бизнес OpenAPI (`POST /api/v1/payment/ruble-transfer/pay`).
 *
 * Обязательные поля по спецификации Т-Банк Бизнес OpenAPI (`to` + `purpose`):
 * - `to.name` — полное юр. наименование получателя (ООО / ИП)
 * - `to.inn` — ИНН (10 цифр для ООО или 12 цифр для ИП с проверкой контрольной суммы)
 * - `to.kpp` — КПП (9 цифр, обязательно для юрлиц с 10-значным ИНН; для ИП не требуется)
 * - `to.accountNumber` — расчётный счёт (20 цифр)
 * - `to.bik` — БИК банка получателя (9 цифр, начинается с `04`)
 * - `to.bankName` — наименование банка получателя
 * - `to.corrAccountNumber` — корреспондентский счёт банка (20 цифр, начинается с `30101`)
 * - `vatRate` — режим НДС для корректного формирования `purpose` и УПД
 */
export function assessAgencyPayoutRequisites(
  org: AgencyRequisitesInput | null | undefined,
): AgencyRequisitesAssessment {
  if (!org) {
    return {
      ready: false,
      missing: [
        "полное юр. наименование",
        "ИНН",
        "расчётный счёт (20 цифр)",
        "БИК банка (9 цифр)",
        "корр. счёт (20 цифр)",
        "наименование банка",
      ],
      summary: null,
    };
  }

  const missing: string[] = [];
  const legalName = (org.legalName ?? "").trim();
  const inn = normalizeDigits(org.inn, 12);
  const kpp = normalizeDigits(org.kpp, 9);
  const bankAccount = normalizeDigits(org.bankAccount, 20);
  const bankBik = normalizeDigits(org.bankBik, 9);
  const bankName = (org.bankName ?? "").trim();
  const bankCorrAccount = normalizeDigits(org.bankCorrAccount, 20);
  const vatRate = normalizeAgencyVatRate(org.vatRate);

  if (legalName.length < 3) {
    missing.push("полное юр. наименование");
  }
  if (!validateRussianOrgInn(inn)) {
    missing.push("корректный ИНН (10 или 12 цифр)");
  }
  if (inn.length === 10 && !validateRussianKpp(kpp)) {
    missing.push("КПП (9 цифр для ООО/юрлица)");
  }
  if (!validateRussianBankAccount(bankAccount)) {
    missing.push("расчётный счёт (20 цифр)");
  }
  if (!validateRussianBik(bankBik)) {
    missing.push("БИК банка (9 цифр, начинается с 04)");
  }
  if (!validateRussianCorrAccount(bankCorrAccount)) {
    missing.push("корр. счёт банка (20 цифр, начинается с 30101)");
  }
  if (bankName.length < 2) {
    missing.push("наименование банка");
  }
  if (vatRate === null) {
    missing.push("режим НДС");
  }

  const ready = missing.length === 0;
  const vatLabel = vatRate === null ? "" : vatRate === 0 ? "без НДС" : `НДС ${vatRate}%`;
  const summary = ready
    ? `${legalName} · ИНН ${inn} · р/с •••• ${bankAccount.slice(-4)} (${bankName}, БИК ${bankBik}) · ${vatLabel}`
    : null;

  return { ready, missing, summary };
}

export function formatVatPurposeSuffix(vatRate: AgencyVatRate, amountRub: number): string {
  if (vatRate === 0) return "Без НДС.";
  const vatAmount = Math.round(((amountRub * vatRate) / (100 + vatRate)) * 100) / 100;
  return `В т.ч. НДС ${vatRate}% — ${vatAmount.toFixed(2)} руб.`;
}
