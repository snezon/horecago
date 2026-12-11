"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { formatRub } from "@/lib/datetime";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { createDepositInvoiceAction } from "./actions";

const PRESETS = [50_000, 100_000, 250_000];

export function DepositTopUpCard({
  recommendedAmount,
  fromStr,
  toStr,
}: {
  recommendedAmount: number;
  fromStr: string;
  toStr: string;
}) {
  const initial = recommendedAmount >= 5_000 ? recommendedAmount : 50_000;
  const [amount, setAmount] = useState<string>(String(initial));

  return (
    <form action={createDepositInvoiceAction} className="space-y-3">
      <input type="hidden" name="from" value={fromStr} />
      <input type="hidden" name="to" value={toStr} />

      <div className="flex flex-wrap items-center gap-2">
        {recommendedAmount >= 5_000 && (
          <button
            type="button"
            onClick={() => setAmount(String(recommendedAmount))}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              Number(amount) === recommendedAmount
                ? "bg-[#5250F7] text-white"
                : "bg-[#EEF2FF] text-[#4338CA] hover:bg-[#E0E7FF]"
            }`}
          >
            Под текущие смены: {formatRub(recommendedAmount)} ₽
          </button>
        )}
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => setAmount(String(preset))}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              Number(amount) === preset
                ? "bg-[#111111] text-white"
                : "bg-black/[0.06] text-[#111111] hover:bg-black/[0.1]"
            }`}
          >
            {formatRub(preset)} ₽
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[180px] max-w-[240px]">
          <input
            type="number"
            name="amountRub"
            min={5000}
            max={50000000}
            step={1}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Сумма, ₽"
            className="input !py-2.5 pr-8 text-sm font-semibold tabular-nums"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-black/45">₽</span>
        </div>

        <SubmitButton
          pendingLabel="Формируем счёт…"
          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white px-5 py-2.5 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
        >
          <FileText className="w-3.5 h-3.5" />
          Выставить счёт на пополнение с р/с
        </SubmitButton>
      </div>
    </form>
  );
}
