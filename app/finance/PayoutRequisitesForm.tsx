"use client";

import { useState } from "react";
import { CheckCircle2, AlertCircle, Smartphone, Building2 } from "lucide-react";
import { PhoneInput } from "@/app/_components/PhoneInput";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { WORKER_PAYOUT_BANKS, type WorkerPayoutMethod } from "@/lib/domain/finance";
import { saveWorkerPayoutRequisitesAction } from "./actions";

interface Props {
  initial: {
    fullName: string;
    inn: string;
    birthDate: string;
    passportSeries: string;
    passportNumber: string;
    npdStatus: string | null;
    jumpContractorId: string | null;
    payoutMethod: WorkerPayoutMethod;
    payoutPhone: string;
    payoutBankName: string;
    payoutBankAccount: string;
    payoutBankBik: string;
  };
  ready: boolean;
  missing: string[];
}

export function PayoutRequisitesForm({ initial, ready, missing }: Props) {
  const [method, setMethod] = useState<WorkerPayoutMethod>(initial.payoutMethod);
  const [inn, setInn] = useState(initial.inn);
  const [passSeries, setPassSeries] = useState(initial.passportSeries);
  const [passNumber, setPassNumber] = useState(initial.passportNumber);
  const [bankAccount, setBankAccount] = useState(initial.payoutBankAccount);
  const [bankBik, setBankBik] = useState(initial.payoutBankBik);

  return (
    <section id="requisites" className="card space-y-5 scroll-mt-24">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="section-title">Реквизиты для выплат (Jump.Finance · Т-Банк)</h2>
          <p className="text-xs text-ink-500 mt-1">
            Эти данные нужны Jump.Finance, чтобы перевести вам деньги за закрытые смены и автоматически сформировать чек самозанятого (НПД).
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
          {initial.jumpContractorId && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-medium">
              Jump ID #{initial.jumpContractorId}
            </span>
          )}
        </div>
      </div>

      {!ready && missing.length > 0 && (
        <div className="rounded-2xl bg-[#FEF3C7]/70 border border-[#F59E0B]/25 px-4 py-3 text-xs text-[#92400E]">
          Чтобы отель мог перевести выплату, заполните: <b>{missing.join(", ")}</b>.
        </div>
      )}

      <form action={saveWorkerPayoutRequisitesAction} className="space-y-4">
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
            <label className="label">ИНН физлица (12 цифр) *</label>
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
              На расчётный счёт (20 цифр + БИК)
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
                <label className="label">Номер счёта физлица (20 цифр) *</label>
                <input
                  name="payoutBankAccount"
                  inputMode="numeric"
                  required
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value.replace(/\D/g, "").slice(0, 20))}
                  placeholder="40817810000000000000"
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
          <SubmitButton pendingLabel="Сохраняем и проверяем НПД…" className="btn-primary !py-2.5 !px-6">
            Сохранить реквизиты
          </SubmitButton>
        </div>
      </form>
    </section>
  );
}
