"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Landmark, Loader2, Pencil } from "lucide-react";
import { CitySelect } from "@/app/_components/CitySelect";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import {
  validateRussianBankAccount,
  validateRussianBik,
  validateRussianCorrAccount,
  validateRussianKpp,
  validateRussianOrgInn,
} from "@/lib/domain/agency-requisites";
import {
  updateAgencyRequisites,
  type AgencyRequisitesField,
} from "./actions";

interface Props {
  canManage: boolean;
  initialReady: boolean;
  initialSummary: string | null;
  org: {
    name: string;
    legalName: string | null;
    inn: string | null;
    kpp: string | null;
    vatRate: number | null;
    edoId: string | null;
    city: string | null;
    address: string | null;
    bankAccount: string | null;
    bankBik: string | null;
    bankCorrAccount: string | null;
    bankName: string | null;
  };
}

type FieldErrors = Partial<Record<AgencyRequisitesField, string>>;

function onlyDigits(raw: string, maxLen: number): string {
  return raw.replace(/\D/g, "").slice(0, maxLen);
}

export function AgencyRequisitesForm({ org, canManage, initialReady, initialSummary }: Props) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);

  const [name, setName] = useState(org.name ?? "");
  const [legalName, setLegalName] = useState(org.legalName ?? "");
  const [inn, setInn] = useState(onlyDigits(org.inn ?? "", 12));
  const [kpp, setKpp] = useState(onlyDigits(org.kpp ?? "", 9));
  const [vatRate, setVatRate] = useState(String(org.vatRate ?? 0));
  const [edoId, setEdoId] = useState(org.edoId ?? "");
  const [city, setCity] = useState(org.city ?? "Москва");
  const [address, setAddress] = useState(org.address ?? "");
  const [bankAccount, setBankAccount] = useState(onlyDigits(org.bankAccount ?? "", 20));
  const [bankBik, setBankBik] = useState(onlyDigits(org.bankBik ?? "", 9));
  const [bankCorrAccount, setBankCorrAccount] = useState(
    onlyDigits(org.bankCorrAccount ?? "", 20),
  );
  const [bankName, setBankName] = useState(org.bankName ?? "");

  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(initialReady);
  const [justSaved, setJustSaved] = useState(false);
  const [summary, setSummary] = useState<string | null>(initialSummary);
  const [saving, setSaving] = useState(false);

  const clearError = (field: AgencyRequisitesField) => {
    setFormError(null);
    setJustSaved(false);
    if (errors[field]) {
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        return copy;
      });
    }
  };

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (name.trim().length < 2) {
      next.name = "Укажите название агентства";
    }
    if (legalName.trim().length < 3) {
      next.legalName = "Укажите полное юридическое наименование (ООО или ИП)";
    }
    if (!inn) {
      next.inn = "Укажите ИНН (10 цифр для ООО/юрлица или 12 цифр для ИП)";
    } else if (inn.length !== 10 && inn.length !== 12) {
      next.inn = `Сейчас введено ${inn.length} цифр — нужно ровно 10 (ООО) или 12 (ИП)`;
    } else if (!validateRussianOrgInn(inn)) {
      next.inn = "Неверная контрольная сумма ИНН (проверьте цифры по данным ФНС)";
    }

    if (inn.length === 10) {
      if (!kpp) {
        next.kpp = "Для ООО/юрлица (ИНН 10 цифр) обязательно укажите КПП — 9 цифр";
      } else if (!validateRussianKpp(kpp)) {
        next.kpp = `Сейчас введено ${kpp.length} цифр — КПП должен содержать ровно 9 цифр`;
      }
    } else if (kpp && !validateRussianKpp(kpp)) {
      next.kpp = "КПП должен содержать 9 цифр (для ИП оставьте поле пустым)";
    }

    if (!bankAccount) {
      next.bankAccount = "Укажите расчётный счёт — ровно 20 цифр";
    } else if (!validateRussianBankAccount(bankAccount)) {
      next.bankAccount = `Сейчас введено ${bankAccount.length} цифр — нужно ровно 20 цифр`;
    }

    if (!bankBik) {
      next.bankBik = "Укажите БИК банка — 9 цифр, начинается с 04";
    } else if (!validateRussianBik(bankBik)) {
      next.bankBik =
        bankBik.length !== 9
          ? `Сейчас введено ${bankBik.length} цифр — нужно ровно 9 цифр (начинается с 04)`
          : "Российский БИК банка всегда начинается с 04 (например: 044525974)";
    }

    if (!bankCorrAccount) {
      next.bankCorrAccount = "Укажите корр. счёт банка — 20 цифр, начинается с 30101";
    } else if (!validateRussianCorrAccount(bankCorrAccount)) {
      next.bankCorrAccount =
        bankCorrAccount.length !== 20
          ? `Сейчас введено ${bankCorrAccount.length} цифр — нужно ровно 20 цифр (начинается с 30101)`
          : "Корреспондентский счёт банка должен начинаться с 30101";
    }

    if (bankName.trim().length < 2) {
      next.bankName = "Укажите наименование банка (например: АО «ТБанк»)";
    }

    return next;
  }

  function focusField(field: string) {
    const el = formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus();
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManage || saving) return;

    const nextErrors = validate();
    const errorCount = Object.keys(nextErrors).length;
    if (errorCount > 0) {
      setErrors(nextErrors);
      setFormError(
        errorCount === 1
          ? "Исправьте поле, выделенное красным ниже — остальные данные сохранены."
          : `Проверьте поля, выделенные красным (${errorCount}) — введённые данные сохранены.`,
      );
      setJustSaved(false);
      const firstKey = Object.keys(nextErrors)[0];
      if (firstKey) focusField(firstKey);
      return;
    }

    setErrors({});
    setFormError(null);
    setJustSaved(false);
    setSaving(true);

    try {
      const fd = new FormData();
      fd.set("name", name.trim());
      fd.set("legalName", legalName.trim());
      fd.set("inn", inn);
      fd.set("kpp", inn.length === 12 ? "" : kpp);
      fd.set("vatRate", vatRate);
      fd.set("edoId", edoId.trim());
      fd.set("city", city.trim());
      fd.set("address", address.trim());
      fd.set("bankAccount", bankAccount);
      fd.set("bankBik", bankBik);
      fd.set("bankCorrAccount", bankCorrAccount);
      fd.set("bankName", bankName.trim());

      const res = await updateAgencyRequisites(fd);
      if (!res.ok) {
        if (res.field) {
          setErrors({ [res.field]: res.error });
          focusField(res.field);
        }
        setFormError(res.error);
        return;
      }

      if (inn.length === 12) setKpp("");
      setSummary(res.summary);
      setJustSaved(true);
      if (res.ready) {
        setCollapsed(true);
        requestAnimationFrame(() => {
          statusRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
      router.refresh();
    } catch {
      setFormError("Не удалось сохранить реквизиты. Проверьте соединение и попробуйте ещё раз.");
    } finally {
      setSaving(false);
    }
  }

  if (collapsed) {
    return (
      <div ref={statusRef} className="space-y-4">
        <div className="rounded-[20px] bg-[#ECFCCB] border border-[#BEF264] px-4 py-3.5 text-[#3F6212] space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {justSaved
                ? "Реквизиты успешно сохранены"
                : "Реквизиты заполнены и готовы к выплатам"}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#3F6212]/90">
            Подача сотрудников на смены отелей и выплаты по сменам открыты.
          </p>
        </div>

        <div className="rounded-2xl bg-[#F4F4F5]/80 px-4 py-3 text-xs text-black/75 space-y-1">
          <div className="font-medium text-[#111111]">{name || legalName}</div>
          {summary && <div className="leading-relaxed break-words">{summary}</div>}
          {(city || address) && (
            <div className="text-black/55 break-words">
              {[city, address].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <Link
            href="/agency/shifts"
            className="w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-[#111111] text-white px-5 py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors"
          >
            Перейти к сменам
          </Link>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setCollapsed(false);
                setJustSaved(false);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-full border border-black/[0.12] bg-white px-5 py-2.5 text-sm font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              Редактировать реквизиты
            </button>
          )}
        </div>
      </div>
    );
  }

  const inputErrClass =
    "!border-[#DC2626] !bg-[#FEF2F2]/70 ring-2 ring-[#DC2626]/20 focus:!border-[#DC2626] focus:ring-[#DC2626]/30";
  const isIpInn = inn.length === 12;

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-5">
      {formError && (
        <div
          role="alert"
          className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs sm:text-sm text-[#991B1B] font-medium flex items-start gap-2.5"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626] shrink-0 mt-1.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <div className="space-y-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wider text-black/45">
          1. Юридическое лицо или ИП
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Название агентства (видят отели) *
            </label>
            <input
              name="name"
              aria-invalid={Boolean(errors.name)}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                clearError("name");
              }}
              className={`input !text-sm ${errors.name ? inputErrClass : ""}`}
            />
            {errors.name && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.name}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Полное юридическое наименование *
            </label>
            <input
              name="legalName"
              aria-invalid={Boolean(errors.legalName)}
              value={legalName}
              onChange={(e) => {
                setLegalName(e.target.value);
                clearError("legalName");
              }}
              placeholder="ООО «ПрофСтафф» или ИП Иванов Иван Иванович"
              className={`input !text-sm ${errors.legalName ? inputErrClass : ""}`}
            />
            {errors.legalName && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.legalName}</p>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-black/65">
                ИНН (10 ООО / 12 ИП) *
              </label>
              <span
                className={`text-[11px] tabular-nums ${
                  errors.inn ? "text-[#DC2626] font-medium" : "text-black/40"
                }`}
              >
                {inn.length} цифр
              </span>
            </div>
            <input
              name="inn"
              inputMode="numeric"
              aria-invalid={Boolean(errors.inn)}
              value={inn}
              onChange={(e) => {
                setInn(onlyDigits(e.target.value, 12));
                clearError("inn");
                clearError("kpp");
              }}
              placeholder="7701234567"
              className={`input !text-sm font-mono ${errors.inn ? inputErrClass : ""}`}
            />
            {errors.inn && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.inn}</p>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-black/65">
                КПП {inn.length === 10 ? "*" : "(для ООО)"}
              </label>
              <span
                className={`text-[11px] tabular-nums ${
                  errors.kpp ? "text-[#DC2626] font-medium" : "text-black/40"
                }`}
              >
                {isIpInn ? "не нужен ИП" : `${kpp.length}/9`}
              </span>
            </div>
            <input
              name="kpp"
              inputMode="numeric"
              disabled={isIpInn}
              aria-invalid={Boolean(errors.kpp)}
              value={isIpInn ? "" : kpp}
              onChange={(e) => {
                setKpp(onlyDigits(e.target.value, 9));
                clearError("kpp");
              }}
              placeholder={isIpInn ? "Для ИП не требуется" : "770101001"}
              className={`input !text-sm font-mono ${isIpInn ? "opacity-55 bg-[#F4F4F5]" : ""} ${errors.kpp ? inputErrClass : ""}`}
            />
            {errors.kpp && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.kpp}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Режим НДС (для назначения платежа) *
            </label>
            <select
              name="vatRate"
              value={vatRate}
              onChange={(e) => {
                setVatRate(e.target.value);
                setJustSaved(false);
              }}
              className="input !text-sm"
            >
              <option value="0">Без НДС (УСН)</option>
              <option value="5">НДС 5% (УСН)</option>
              <option value="7">НДС 7% (УСН)</option>
              <option value="20">НДС 20% (ОСНО)</option>
              <option value="22">НДС 22% (ОСНО)</option>
            </select>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              ID ЭДО (Диадок / СБИС)
            </label>
            <input
              name="edoId"
              value={edoId}
              onChange={(e) => {
                setEdoId(e.target.value);
                setJustSaved(false);
              }}
              placeholder="2BM-..."
              className="input !text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Город</label>
            <CitySelect
              name="city"
              label={null}
              value={city}
              onCityChange={(v) => {
                setCity(v);
                setJustSaved(false);
              }}
              placeholder="Москва"
              inputClassName="input !text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Юридический / офисный адрес
            </label>
            <AddressAutocomplete
              name="address"
              latName=""
              lngName=""
              city={city}
              value={address}
              onSelectAddress={(item) => {
                setAddress(item.address);
                if (item.city) setCity(item.city);
                setJustSaved(false);
              }}
              placeholder="г. Москва, ул. Тверская, д. 1"
              inputClassName="input !text-sm"
            />
          </div>
        </div>
      </div>

      <div className="space-y-3.5 pt-4 border-t border-black/[0.06]">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-black/45">
          <Landmark className="w-3.5 h-3.5 text-[#5250F7]" />
          <span>2. Банковский счёт для выплат по сменам</span>
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-black/65">
                Расчётный счёт (20 цифр) *
              </label>
              <span
                className={`text-[11px] tabular-nums ${
                  errors.bankAccount
                    ? "text-[#DC2626] font-medium"
                    : bankAccount.length === 20
                      ? "text-[#3F6212] font-medium"
                      : "text-black/40"
                }`}
              >
                {bankAccount.length}/20
              </span>
            </div>
            <input
              name="bankAccount"
              inputMode="numeric"
              aria-invalid={Boolean(errors.bankAccount)}
              value={bankAccount}
              onChange={(e) => {
                setBankAccount(onlyDigits(e.target.value, 20));
                clearError("bankAccount");
              }}
              placeholder="40702810000000000000"
              className={`input !text-sm font-mono ${errors.bankAccount ? inputErrClass : ""}`}
            />
            {errors.bankAccount && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.bankAccount}</p>
            )}
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-black/65">
                БИК банка (9 цифр, с 04) *
              </label>
              <span
                className={`text-[11px] tabular-nums ${
                  errors.bankBik
                    ? "text-[#DC2626] font-medium"
                    : bankBik.length === 9
                      ? "text-[#3F6212] font-medium"
                      : "text-black/40"
                }`}
              >
                {bankBik.length}/9
              </span>
            </div>
            <input
              name="bankBik"
              inputMode="numeric"
              aria-invalid={Boolean(errors.bankBik)}
              value={bankBik}
              onChange={(e) => {
                setBankBik(onlyDigits(e.target.value, 9));
                clearError("bankBik");
              }}
              placeholder="044525974"
              className={`input !text-sm font-mono ${errors.bankBik ? inputErrClass : ""}`}
            />
            {errors.bankBik && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.bankBik}</p>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-black/65">
                Корр. счёт (20 цифр, с 30101) *
              </label>
              <span
                className={`text-[11px] tabular-nums ${
                  errors.bankCorrAccount
                    ? "text-[#DC2626] font-medium"
                    : bankCorrAccount.length === 20
                      ? "text-[#3F6212] font-medium"
                      : "text-black/40"
                }`}
              >
                {bankCorrAccount.length}/20
              </span>
            </div>
            <input
              name="bankCorrAccount"
              inputMode="numeric"
              aria-invalid={Boolean(errors.bankCorrAccount)}
              value={bankCorrAccount}
              onChange={(e) => {
                setBankCorrAccount(onlyDigits(e.target.value, 20));
                clearError("bankCorrAccount");
              }}
              placeholder="30101810145250000974"
              className={`input !text-sm font-mono ${errors.bankCorrAccount ? inputErrClass : ""}`}
            />
            {errors.bankCorrAccount && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.bankCorrAccount}</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Наименование банка *
            </label>
            <input
              name="bankName"
              aria-invalid={Boolean(errors.bankName)}
              value={bankName}
              onChange={(e) => {
                setBankName(e.target.value);
                clearError("bankName");
              }}
              placeholder="АО «ТБанк»"
              className={`input !text-sm ${errors.bankName ? inputErrClass : ""}`}
            />
            {errors.bankName && (
              <p className="text-xs font-medium text-[#DC2626] mt-1.5">{errors.bankName}</p>
            )}
          </div>
        </div>
      </div>

      {canManage ? (
        <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2.5">
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white px-6 py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? "Сохраняем..." : "Сохранить реквизиты"}
          </button>
          {summary && (
            <button
              type="button"
              onClick={() => {
                setErrors({});
                setFormError(null);
                setCollapsed(true);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center rounded-full border border-black/[0.12] bg-white px-5 py-2.5 text-sm font-medium text-black/70 hover:bg-[#F4F4F5] transition-colors"
            >
              Свернуть
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-black/45">
          Изменять реквизиты и управлять доступом команды может владелец или администратор агентства.
        </p>
      )}
    </form>
  );
}
