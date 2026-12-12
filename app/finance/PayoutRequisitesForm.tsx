"use client";

import { useState } from "react";
import { CheckCircle2, AlertCircle, Smartphone, Building2, Pencil, ChevronUp } from "lucide-react";
import { PhoneInput } from "@/app/_components/PhoneInput";
import { SubmitButton } from "@/app/_components/SubmitButton";
import {
  WORKER_PAYOUT_BANKS,
  type WorkerPayoutMethod,
  type WorkerTaxStatus,
} from "@/lib/domain/finance-shared";
import { saveWorkerPayoutRequisitesAction } from "./actions";

interface Props {
  initial: {
    fullName: string;
    inn: string;
    birthDate: string;
    passportSeries: string;
    passportNumber: string;
    npdStatus: string | null;
    taxStatus: WorkerTaxStatus;
    jumpContractorId: string | null;
    payoutMethod: WorkerPayoutMethod;
    payoutPhone: string;
    payoutBankName: string;
    payoutBankAccount: string;
    payoutBankBik: string;
  };
  ready: boolean;
  missing: string[];
  summaryText?: string | null;
}

export function PayoutRequisitesForm({ initial, ready, missing, summaryText }: Props) {
  const [editing, setEditing] = useState(!ready);
  const [taxStatus, setTaxStatus] = useState<WorkerTaxStatus>(initial.taxStatus);
  const [method, setMethod] = useState<WorkerPayoutMethod>(
    initial.taxStatus === "IP" ? "BANK_ACCOUNT" : initial.payoutMethod,
  );
  const [inn, setInn] = useState(initial.inn);
  const [passSeries, setPassSeries] = useState(initial.passportSeries);
  const [passNumber, setPassNumber] = useState(initial.passportNumber);
  const [bankAccount, setBankAccount] = useState(initial.payoutBankAccount);
  const [bankBik, setBankBik] = useState(initial.payoutBankBik);

  function selectTaxStatus(next: WorkerTaxStatus) {
    setTaxStatus(next);
    if (next === "IP") {
      setMethod("BANK_ACCOUNT");
    }
  }

  return (
    <section id="requisites" className="card space-y-5 scroll-mt-24">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="section-title">Реквизиты для выплат (Jump.Finance · Т-Банк)</h2>
          <p className="text-xs text-ink-500 mt-1">
            Эти данные нужны Jump.Finance, чтобы автоматически перевести вам деньги за закрытые смены и сформировать чек НПД или акт для ИП.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {ready ? (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Готово к выплатам
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
              <AlertCircle className="w-3.5 h-3.5" />
              Нужно заполнить
            </span>
          )}
          {initial.npdStatus === "ACTIVE" && (
            <span className="badge-success">НПД активен</span>
          )}
          {initial.npdStatus === "INACTIVE" && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#FFF1F2] text-[#9F1239] text-xs font-medium">
              НПД не оформлен
            </span>
          )}
          {initial.jumpContractorId ? (
            <span className="px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
              Jump.Finance пройден, можете получать автовыплаты
            </span>
          ) : initial.inn ? (
            <span className="px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
              Jump не синхронизирован
            </span>
          ) : null}
          {ready && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-1 text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors"
            >
              {editing ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  Свернуть
                </>
              ) : (
                <>
                  <Pencil className="w-3.5 h-3.5" />
                  Изменить
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!ready && missing.length > 0 && (
        <div className="rounded-2xl bg-[#FEF3C7]/70 border border-[#F59E0B]/25 px-4 py-3 text-xs text-[#92400E]">
          Чтобы отель мог перевести выплату, заполните: <b>{missing.join(", ")}</b>.
        </div>
      )}

      {!editing && ready ? (
        <div className="grid sm:grid-cols-3 gap-4 text-sm pt-1">
          <div>
            <div className="text-[11px] uppercase text-black/45">Получатель</div>
            <div className="font-medium text-[#111111]">{initial.fullName}</div>
            <div className="text-xs text-black/50 mt-0.5">
              {initial.taxStatus === "IP"
                ? "ИП (УСН / ПСН)"
                : initial.taxStatus === "IP_NPD"
                  ? "ИП на НПД"
                  : "Самозанятый (НПД)"}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-black/45">ИНН</div>
            <div className="font-mono text-[#111111]">{initial.inn}</div>
          </div>
          <div>
            <div className="text-[11px] uppercase text-black/45">Способ получения</div>
            <div className="font-medium text-[#111111]">{summaryText || "Сохранено"}</div>
          </div>
        </div>
      ) : (
      <form action={saveWorkerPayoutRequisitesAction} className="space-y-4">
        <div className="space-y-2">
          <input type="hidden" name="taxStatus" value={taxStatus} />
          <div className="label">Налоговый статус</div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "NPD" as const, label: "Самозанятый (НПД)" },
                { key: "IP_NPD" as const, label: "ИП на НПД" },
                { key: "IP" as const, label: "ИП (УСН / ПСН)" },
              ]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => selectTaxStatus(opt.key)}
                className={`px-4 py-2 rounded-full text-xs font-medium border transition-colors ${
                  taxStatus === opt.key
                    ? "bg-[#111111] text-white border-[#111111]"
                    : "bg-white text-black/70 border-black/15 hover:bg-[#F4F4F5]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {taxStatus === "IP" && (
            <p className="text-[11px] text-ink-500">
              Для ИП на УСН/ПСН выплата перечисляется на расчётный счёт ИП (начинается с 40802…), акт оказанных услуг формируется и подписывается в Jump.Finance.
            </p>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="label">ФИО полностью (как в паспорте и банке) *</label>
            <input
              name="fullName"
              defaultValue={initial.fullName}
              required
              placeholder="Иванова Мария Александровна"
              className="input"
            />
          </div>

          <div>
            <label className="label">ИНН (ИП или СЗ, 12 цифр) *</label>
            <input
              name="inn"
              inputMode="numeric"
              required
              value={inn}
              onChange={(e) => setInn(e.target.value.replace(/\D/g, "").slice(0, 12))}
              placeholder="770012345678"
              className="input"
            />
            <p className="text-[11px] text-ink-400 mt-1">
              При сохранении проверим статус самозанятого (НПД) в ФНС.
            </p>
          </div>

          <div>
            <label className="label">Дата рождения *</label>
            <input
              name="birthDate"
              type="date"
              required
              defaultValue={initial.birthDate}
              className="input"
            />
          </div>

          <div>
            <label className="label">Серия паспорта (4 цифры) *</label>
            <input
              name="passportSeries"
              inputMode="numeric"
              required
              value={passSeries}
              onChange={(e) => setPassSeries(e.target.value.replace(/\D/g, "").slice(0, 4))}
              placeholder="4510"
              className="input"
            />
          </div>

          <div>
            <label className="label">Номер паспорта (6 цифр) *</label>
            <input
              name="passportNumber"
              inputMode="numeric"
              required
              value={passNumber}
              onChange={(e) => setPassNumber(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="123456"
              className="input"
            />
          </div>
        </div>

        {/* Выбор способа получения выплаты */}
        <div className="pt-2 border-t border-black/[0.06] space-y-3">
          <input type="hidden" name="payoutMethod" value={method} />
          <div className="label">Куда переводить деньги</div>
          <div className="flex flex-wrap gap-2">
            {taxStatus !== "IP" && (
              <button
                type="button"
                onClick={() => setMethod("SBP")}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium border transition-colors ${
                  method === "SBP"
                    ? "bg-[#111111] text-white border-[#111111]"
                    : "bg-white text-black/70 border-black/15 hover:bg-[#F4F4F5]"
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                По СБП (телефон + банк)
              </button>
            )}
            <button
              type="button"
              onClick={() => setMethod("BANK_ACCOUNT")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium border transition-colors ${
                method === "BANK_ACCOUNT"
                  ? "bg-[#111111] text-white border-[#111111]"
                  : "bg-white text-black/70 border-black/15 hover:bg-[#F4F4F5]"
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              {taxStatus === "IP"
                ? "На расчётный счёт ИП (20 цифр + БИК)"
                : "На расчётный счёт (20 цифр + БИК)"}
            </button>
          </div>

          {method === "SBP" ? (
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="label">Телефон для СБП *</label>
                <PhoneInput
                  name="payoutPhone"
                  defaultValue={initial.payoutPhone}
                  required
                />
              </div>
              <div>
                <label className="label">Банк для СБП *</label>
                <select
                  name="payoutBankName"
                  defaultValue={initial.payoutBankName || "Т-Банк (Тинькофф)"}
                  required
                  className="input"
                >
                  {WORKER_PAYOUT_BANKS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="label">
                  {taxStatus === "IP"
                    ? "Расчётный счёт ИП (20 цифр) *"
                    : "Номер счёта физлица (20 цифр) *"}
                </label>
                <input
                  name="payoutBankAccount"
                  inputMode="numeric"
                  required
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value.replace(/\D/g, "").slice(0, 20))}
                  placeholder={taxStatus === "IP" ? "40802810000000000000" : "40817810000000000000"}
                  className="input font-mono"
                />
              </div>
              <div>
                <label className="label">БИК банка (9 цифр) *</label>
                <input
                  name="payoutBankBik"
                  inputMode="numeric"
                  required
                  value={bankBik}
                  onChange={(e) => setBankBik(e.target.value.replace(/\D/g, "").slice(0, 9))}
                  placeholder="044525974"
                  className="input font-mono"
                />
              </div>
              <div>
                <label className="label">Название банка</label>
                <input
                  name="payoutBankName"
                  defaultValue={initial.payoutBankName}
                  placeholder="Например: Т-Банк"
                  className="input"
                />
              </div>
            </div>
          )}
        </div>

        <div className="pt-1">
          <SubmitButton pendingLabel="Сохраняем и проверяем в Jump…" className="btn-primary !py-2.5 !px-6">
            Сохранить реквизиты
          </SubmitButton>
        </div>
      </form>
      )}
    </section>
  );
}
