"use client";

import { useState } from "react";
import { Upload, CheckCircle2, AlertTriangle } from "lucide-react";
import type { UpdReconciliationResult } from "@/lib/domain/diadoc-upd";

export function UpdReconciler({ from, to }: { from: string; to: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<UpdReconciliationResult | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setResult(null);
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set("from", from);
    fd.set("to", to);

    setLoading(true);
    try {
      const res = await fetch("/api/hr/reconcile-upd", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Ошибка сверки файла");
      } else {
        setResult(data);
      }
    } catch {
      setError("Не удалось отправить файл на сверку");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="section-title">Авто-сверка входящего УПД из Контур.Диадок</h2>
        <p className="text-xs text-ink-500 mt-1">
          Загрузите XML-файл УПД от агентства (<code>ON_NSCHFDOPPR_*.xml</code> из архива Диадока) — система за секунду сверит часы, ставки и подразделения против подтверждённого табеля.
        </p>
      </div>

      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          name="file"
          accept=".xml"
          required
          className="text-sm file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-ink-100 file:text-ink-800"
        />
        <button disabled={loading} className="btn-primary !py-2 !px-4 text-sm">
          <Upload className="w-4 h-4" />
          {loading ? "Сверяем..." : "Сверить УПД с табелем"}
        </button>
      </form>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4 pt-3 border-t border-ink-100">
          <div
            className={`p-4 rounded-xl border flex items-start gap-3 ${
              result.status === "EXACT_MATCH"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            {result.status === "EXACT_MATCH" ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
            )}
            <div className="text-sm">
              <div className="font-semibold">
                УПД № {result.upd.docNumber} от {result.upd.docDate} · {result.upd.sellerName} (ИНН {result.upd.sellerInn})
              </div>
              {result.status === "EXACT_MATCH" ? (
                <div>Совпадает копейка в копейку с табелем ({result.systemHours} ч · {result.systemTotalWithVat.toLocaleString("ru-RU")} ₽ с НДС). Можно подписывать в Диадоке!</div>
              ) : (
                <div className="space-y-1">
                  {result.buyerInnOk === false && (
                    <div className="font-medium text-[#9F1239]">
                      Внимание: ИНН покупателя в УПД ({result.upd.buyerInn || "не указан"}) не совпадает с реквизитами вашего отеля!
                    </div>
                  )}
                  <div>
                    Найдены расхождения с табелем: в УПД <b>{result.upd.totalHours} ч</b> ({result.upd.subtotal.toLocaleString("ru-RU")} ₽ без НДС / {result.upd.totalWithVat.toLocaleString("ru-RU")} ₽ с НДС),
                    в системе подтверждено <b>{result.systemHours} ч</b> ({result.systemSubtotal.toLocaleString("ru-RU")} ₽ / {result.systemTotalWithVat.toLocaleString("ru-RU")} ₽ с НДС).
                    Разница: <b>{result.hoursDiff > 0 ? `+${result.hoursDiff}` : result.hoursDiff} ч</b> /{" "}
                    <b>{result.subtotalDiff > 0 ? `+${result.subtotalDiff.toLocaleString("ru-RU")}` : result.subtotalDiff.toLocaleString("ru-RU")} ₽</b>
                    {result.totalWithVatDiff !== 0 && (
                      <>
                        {" "}(с НДС: <b>{result.totalWithVatDiff > 0 ? `+${result.totalWithVatDiff.toLocaleString("ru-RU")}` : result.totalWithVatDiff.toLocaleString("ru-RU")} ₽</b>)
                      </>
                    )}.
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2 pr-3">Строка УПД</th>
                  <th className="py-2 pr-3">Часы УПД / Факт</th>
                  <th className="py-2 pr-3">Ставка УПД / Факт</th>
                  <th className="py-2">Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {result.lineChecks.map((c) => (
                  <tr key={c.updLine.lineNumber}>
                    <td className="py-2 pr-3 max-w-md">
                      <div className="text-ink-900">{c.updLine.name}</div>
                      {c.matchedDepartment && (
                        <div className="text-ink-400">ЦФО: {c.matchedDepartment}</div>
                      )}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {c.updLine.hours} ч / <b>{c.systemHours} ч</b>
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {c.updLine.hourlyRate} ₽ / <b>{c.systemRate ?? "—"} ₽</b>
                    </td>
                    <td className="py-2">
                      {c.ok ? (
                        <span className="badge-success">Ок</span>
                      ) : (
                        <span className="badge-warning">
                          Δ {c.hoursDiff} ч, {c.rateDiff} ₽/ч
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
