"use client";

import { useState } from "react";
import { Smartphone, Building2, Wallet } from "lucide-react";
import { PhoneInput } from "@/app/_components/PhoneInput";
import {
  WORKER_PAYOUT_BANKS,
  type WorkerPayoutMethod,
  type WorkerTaxStatus,
} from "@/lib/domain/finance-shared";

interface Props {
  initialTaxStatus: WorkerTaxStatus;
  initialMethod: WorkerPayoutMethod;
  initialPhone: string;
  initialBankName: string;
  initialBankAccount: string;
  initialBankBik: string;
}

export function WorkerPayoutFields({
  initialTaxStatus,
  initialMethod,
  initialPhone,
  initialBankName,
  initialBankAccount,
  initialBankBik,
}: Props) {
  const [taxStatus, setTaxStatus] = useState<WorkerTaxStatus>(initialTaxStatus);
  const [method, setMethod] = useState<WorkerPayoutMethod>(
    initialTaxStatus === "IP" ? "BANK_ACCOUNT" : initialMethod,
  );
  const [bankAccount, setBankAccount] = useState(initialBankAccount);
  const [bankBik, setBankBik] = useState(initialBankBik);

  function selectTaxStatus(next: WorkerTaxStatus) {
    setTaxStatus(next);
    if (next === "IP") {
      setMethod("BANK_ACCOUNT");
    }
  }

  return (
    <div
      id="payout-requisites"
      className="rounded-2xl border border-black/[0.08] bg-[#FAFAFB] p-4 sm:p-5 space-y-4 scroll-mt-24"
    >
      <div className="space-y-1">
        <div className="text-sm font-semibold text-[#111111] flex items-center gap-2">
          <Wallet className="w-4 h-4 text-[#5250F7]" />
          Данные для получения автовыплат (Jump.Finance)
        </div>
        <p className="text-xs text-black/55">
          Укажите налоговый статус и куда автоматически переводить деньги после закрытия смены супервайзером.
        </p>
      </div>

      {/* Налоговый статус */}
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
              className={`px-3.5 py-2 rounded-full text-xs font-medium border transition-colors ${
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
          <p className="text-[11px] text-black/55">
            Для ИП на УСН/ПСН выплата переводится на расчётный счёт ИП (начинается с 40802…), акт подписывается в Jump.Finance.
          </p>
        )}
      </div>

      {/* Способ получения */}
      <div className="space-y-3 pt-1">
        <input type="hidden" name="payoutMethod" value={method} />
        <div className="label">Куда переводить выплаты</div>
        <div className="flex flex-wrap gap-2">
          {taxStatus !== "IP" && (
            <button
              type="button"
              onClick={() => setMethod("SBP")}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-medium border transition-colors ${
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
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-medium border transition-colors ${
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
              <label className="label">Телефон для СБП</label>
              <PhoneInput
                name="payoutPhone"
                defaultValue={initialPhone}
                required={false}
              />
            </div>
            <div>
              <label className="label">Банк для СБП</label>
              <select
                name="payoutBankName"
                defaultValue={initialBankName || "Т-Банк (Тинькофф)"}
                className="input bg-white"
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
                  ? "Расчётный счёт ИП (20 цифр)"
                  : "Номер счёта физлица (20 цифр)"}
              </label>
              <input
                name="payoutBankAccount"
                inputMode="numeric"
                value={bankAccount}
                onChange={(e) => setBankAccount(e.target.value.replace(/\D/g, "").slice(0, 20))}
                placeholder={taxStatus === "IP" ? "40802810000000000000" : "40817810000000000000"}
                className="input bg-white font-mono"
              />
            </div>
            <div>
              <label className="label">БИК банка (9 цифр)</label>
              <input
                name="payoutBankBik"
                inputMode="numeric"
                value={bankBik}
                onChange={(e) => setBankBik(e.target.value.replace(/\D/g, "").slice(0, 9))}
                placeholder="044525974"
                className="input bg-white font-mono"
              />
            </div>
            <div>
              <label className="label">Название банка</label>
              <input
                name="payoutBankName"
                defaultValue={initialBankName}
                placeholder="Например: Т-Банк"
                className="input bg-white"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
