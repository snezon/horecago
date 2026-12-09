"use client";

import { useState } from "react";
import { ShieldCheck, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import type { WorkerLookupResult } from "@/lib/domain/worker-lookup";
import { nextRuPhoneValue } from "@/app/_components/PhoneInput";

interface Props {
  inn: string;
  phone: string;
  onInnChange: (v: string) => void;
  onPhoneChange?: (v: string) => void;
  onLookupResult: (res: WorkerLookupResult) => void;
  compact?: boolean;
  innOnly?: boolean;
}

export function WorkerLookupBar({
  inn,
  phone,
  onInnChange,
  onPhoneChange,
  onLookupResult,
  compact = false,
  innOnly = false,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<WorkerLookupResult | null>(null);

  const runLookup = async () => {
    if (!inn.trim() && !phone.trim()) {
      setError("Введите ИНН (12 цифр) или телефон для проверки");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/integrations/worker-lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inn: inn.trim(), phone: phone.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<WorkerLookupResult> & { error?: string };
      if (!res.ok || !Array.isArray(data.sources)) {
        setError(data.error || "Ошибка запроса к сервису проверки");
        return;
      }
      setLastResult(data as WorkerLookupResult);
      onLookupResult(data as WorkerLookupResult);
    } catch {
      setError("Не удалось связаться с сервисом проверки");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[18px] bg-[#F4F4F5] p-3.5 space-y-2.5">
      <div className="space-y-0.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#111111]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#5250F7]" />
          <span>Проверка статуса НПД (ФНС) и поиск в Jump.Finance</span>
        </div>
        <p className="text-[11px] font-light text-black/50">
          По ИНН проверяется статус самозанятого в ФНС; если человек уже есть в вашем Jump.Finance — карточка подтянется.
        </p>
      </div>

      <div
        className={`grid gap-2 ${
          innOnly
            ? "grid-cols-1 sm:grid-cols-[1fr_auto]"
            : compact
              ? "grid-cols-1 sm:grid-cols-[1fr_1fr_auto]"
              : "grid-cols-1 sm:grid-cols-[1fr_1fr_auto]"
        }`}
      >
        <input
          type="text"
          name={innOnly ? "inn" : undefined}
          inputMode="numeric"
          maxLength={12}
          value={inn}
          onChange={(e) => onInnChange(e.target.value.replace(/\D/g, "").slice(0, 12))}
          placeholder="ИНН (12 цифр)"
          className="rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs text-[#111111] placeholder:text-black/40 focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25"
        />
        {!innOnly && onPhoneChange && (
          <input
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => onPhoneChange(nextRuPhoneValue(phone, e.target.value))}
            placeholder="+7 (926) 000-00-00"
            className="rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs text-[#111111] placeholder:text-black/40 focus:outline-none focus:ring-2 focus:ring-[#5250F7]/25"
          />
        )}
        <button
          type="button"
          onClick={runLookup}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-60 whitespace-nowrap"
        >
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Проверить НПД
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-1.5 text-[11px] text-[#BE123C]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {lastResult && (
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {lastResult.sources.map((src) => {
              const cls =
                src.status === "FOUND"
                  ? "bg-[#ECFCCB] text-[#3F6212]"
                  : src.status === "OK"
                    ? "bg-[#EEF2FF] text-[#4338CA]"
                    : src.status === "WARN"
                      ? "bg-[#FEF3C7] text-[#92400E]"
                      : "bg-white text-black/50";
              return (
                <span
                  key={src.id}
                  title={src.detail}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${cls}`}
                >
                  {src.status === "FOUND" && <CheckCircle2 className="w-3 h-3" />}
                  {src.label}
                </span>
              );
            })}
          </div>
          <div className="space-y-0.5">
            {lastResult.sources
              .filter(
                (s) =>
                  s.status === "FOUND" ||
                  s.status === "WARN" ||
                  (s.id === "fns" && s.status === "OK"),
              )
              .slice(0, 3)
              .map((s) => (
                <div key={s.id} className="text-[11px] font-light text-black/60 leading-snug">
                  <span className="font-medium text-black/75">{s.label}:</span> {s.detail}
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
