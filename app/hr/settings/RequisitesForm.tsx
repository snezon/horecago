"use client";

import { useState, useRef } from "react";
import { AlertCircle } from "lucide-react";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { PhoneInput } from "@/app/_components/PhoneInput";
import { AddressAutocomplete } from "@/app/_components/AddressAutocomplete";
import { updateOrgRequisites } from "./actions";

interface Props {
  nextUrl?: string;
  org: {
    name: string;
    legalName: string | null;
    inn: string | null;
    kpp: string | null;
    edoId: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
  };
}

type FieldErrors = Partial<
  Record<"name" | "legalName" | "inn" | "kpp" | "address" | "contactPhone" | "contactEmail", string>
>;

export function RequisitesForm({ org, nextUrl }: Props) {
  const [name, setName] = useState(org.name ?? "");
  const [legalName, setLegalName] = useState(org.legalName ?? "");
  const [inn, setInn] = useState(org.inn ?? "");
  const [kpp, setKpp] = useState(org.kpp ?? "");
  const [edoId, setEdoId] = useState(org.edoId ?? "");
  const [address, setAddress] = useState(org.address ?? "");
  const [contactName, setContactName] = useState(org.contactName ?? "");
  const [contactPhone, setContactPhone] = useState(org.contactPhone ?? "");
  const [contactEmail, setContactEmail] = useState(org.contactEmail ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});

  const formRef = useRef<HTMLFormElement>(null);

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (name.trim().length < 2) {
      next.name = "Укажите название отеля или ресторана";
    }
    if (legalName.trim().length < 2) {
      next.legalName = "Укажите полное юридическое наименование (для УПД и счетов)";
    }
    const cleanInn = inn.replace(/\D/g, "");
    if (!cleanInn) {
      next.inn = "Укажите ИНН организации (10 цифр) или ИП (12 цифр)";
    } else if (cleanInn.length !== 10 && cleanInn.length !== 12) {
      next.inn = "ИНН должен содержать 10 цифр (юрлицо) или 12 цифр (ИП)";
    }
    const cleanKpp = kpp.replace(/\D/g, "");
    if (cleanKpp && cleanKpp.length !== 9) {
      next.kpp = "КПП должен содержать 9 цифр (для ИП оставьте пустым)";
    }
    if (address.trim().length < 5) {
      next.address = "Укажите адрес объекта — по нему подбираются ближайшие исполнители";
    }
    const cleanPhone = contactPhone.replace(/\D/g, "");
    if (cleanPhone.length < 10) {
      next.contactPhone = "Укажите телефон для связи с соискателями";
    }
    const trimmedEmail = contactEmail.trim();
    if (trimmedEmail && !trimmedEmail.includes("@")) {
      next.contactEmail = "Укажите корректный email";
    }
    return next;
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      e.preventDefault();
      setErrors(nextErrors);
      const firstKey = Object.keys(nextErrors)[0];
      const el = formRef.current?.querySelector<HTMLElement>(`[name="${firstKey}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus();
      return;
    }
    setErrors({});
  }

  const clearError = (field: keyof FieldErrors) => {
    if (errors[field]) {
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy[field];
        return copy;
      });
    }
  };

  const hasErrors = Object.keys(errors).length > 0;
  const inputErrClass = "!border-[#E11D48] !bg-[#FFF1F2]/50 focus:!border-[#E11D48]";

  return (
    <form
      ref={formRef}
      action={updateOrgRequisites}
      onSubmit={handleSubmit}
      noValidate
      className="space-y-4"
    >
      {nextUrl && <input type="hidden" name="next" value={nextUrl} />}
      {hasErrors && (
        <div className="rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 text-xs text-[#9F1239] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Заполните обязательные поля реквизитов — они выделены красным ниже.</span>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3.5">
        <div>
          <label className="label">Название отеля / ресторана *</label>
          <input
            name="name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              clearError("name");
            }}
            placeholder="Например: Отель Гранд"
            className={`input ${errors.name ? inputErrClass : ""}`}
          />
          {errors.name && <p className="text-xs text-[#E11D48] mt-1">{errors.name}</p>}
        </div>

        <div>
          <label className="label">Полное юр. наименование (для УПД) *</label>
          <input
            name="legalName"
            value={legalName}
            onChange={(e) => {
              setLegalName(e.target.value);
              clearError("legalName");
            }}
            placeholder='Например: ООО "Гранд Отель"'
            className={`input ${errors.legalName ? inputErrClass : ""}`}
          />
          {errors.legalName && <p className="text-xs text-[#E11D48] mt-1">{errors.legalName}</p>}
        </div>

        <div>
          <label className="label">ИНН *</label>
          <input
            name="inn"
            inputMode="numeric"
            value={inn}
            onChange={(e) => {
              setInn(e.target.value.replace(/[^\d]/g, "").slice(0, 12));
              clearError("inn");
            }}
            placeholder="10 или 12 цифр"
            className={`input ${errors.inn ? inputErrClass : ""}`}
          />
          {errors.inn && <p className="text-xs text-[#E11D48] mt-1">{errors.inn}</p>}
        </div>

        <div>
          <label className="label">КПП (для юрлиц, опционально)</label>
          <input
            name="kpp"
            inputMode="numeric"
            value={kpp}
            onChange={(e) => {
              setKpp(e.target.value.replace(/[^\d]/g, "").slice(0, 9));
              clearError("kpp");
            }}
            placeholder="9 цифр (для ИП не требуется)"
            className={`input ${errors.kpp ? inputErrClass : ""}`}
          />
          {errors.kpp && <p className="text-xs text-[#E11D48] mt-1">{errors.kpp}</p>}
        </div>

        <div className="sm:col-span-2">
          <label className="label">Юридический / фактический адрес объекта *</label>
          <AddressAutocomplete
            name="address"
            latName=""
            lngName=""
            value={address}
            onSelectAddress={(item) => {
              setAddress(item.address);
              clearError("address");
            }}
            placeholder="г. Москва, ул. Тверская, д. 1"
            inputClassName={`input ${errors.address ? inputErrClass : ""}`}
          />
          {errors.address && <p className="text-xs text-[#E11D48] mt-1">{errors.address}</p>}
        </div>

        <div className="sm:col-span-2">
          <label className="label">ID участника ЭДО Диадок (опционально)</label>
          <input
            name="edoId"
            value={edoId}
            onChange={(e) => setEdoId(e.target.value)}
            placeholder="Можно добавить позже, когда настроите обмен УПД"
            className="input"
          />
        </div>

        <div className="sm:col-span-2 pt-3 border-t border-black/[0.08] space-y-3">
          <div>
            <div className="text-sm font-medium text-[#111111]">Контакты для соискателей</div>
            <p className="text-xs text-black/55 mt-0.5">
              По этим контактам исполнители смогут связаться с вами.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3.5">
            <div>
              <label className="label">Телефон для связи *</label>
              <PhoneInput
                name="contactPhone"
                defaultValue={contactPhone}
                required
                className={`input ${errors.contactPhone ? inputErrClass : ""}`}
                onValueChange={(val) => {
                  setContactPhone(val);
                  clearError("contactPhone");
                }}
              />
              {errors.contactPhone && (
                <p className="text-xs text-[#E11D48] mt-1">{errors.contactPhone}</p>
              )}
            </div>
            <div>
              <label className="label">Контактное лицо (опционально)</label>
              <input
                name="contactName"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Например: Отдел кадров / Анна"
                className="input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Email для соискателей (опционально)</label>
              <input
                name="contactEmail"
                type="email"
                value={contactEmail}
                onChange={(e) => {
                  setContactEmail(e.target.value);
                  clearError("contactEmail");
                }}
                placeholder="hr@hotel.ru"
                className={`input ${errors.contactEmail ? inputErrClass : ""}`}
              />
              {errors.contactEmail && (
                <p className="text-xs text-[#E11D48] mt-1">{errors.contactEmail}</p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div>
        <SubmitButton
          pendingLabel="Сохраняем…"
          className="btn-primary !py-2.5 !px-6 disabled:opacity-60"
        >
          {nextUrl ? "Сохранить и перейти к смене" : "Сохранить реквизиты"}
        </SubmitButton>
      </div>
    </form>
  );
}
