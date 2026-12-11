"use client";

import { useState } from "react";
import { Upload, CheckCircle2, AlertTriangle, FileArchive } from "lucide-react";
import type { UpdReconciliationResult } from "@/lib/domain/diadoc-upd";

interface ReconciledDoc extends UpdReconciliationResult {
  sourceFile?: string;
}

interface ReconcileApiResponse extends ReconciledDoc {
  isArchive?: boolean;
  results?: ReconciledDoc[];
  error?: string;
}

export function UpdReconciler({ from, to }: { from: string; to: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isArchive, setIsArchive] = useState(false);
  const [results, setResults] = useState<ReconciledDoc[]>([]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setResults([]);
    setIsArchive(false);
    const form = e.currentTarget;
    const fd = new FormData(form);
    fd.set("from", from);
    fd.set("to", to);

    setLoading(true);
    try {
      const res = await fetch("/api/hr/reconcile-upd", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as ReconcileApiResponse;
      if (!res.ok) {
        setError(data.error || "Ошибка сверки файла");
      } else {
        setIsArchive(Boolean(data.isArchive));
        if (Array.isArray(data.results) && data.results.length > 0) {
          setResults(data.results);
        } else if (data.upd) {
          setResults([data]);
        }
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
        <div className="flex items-center gap-2">
          <FileArchive className="w-4 h-4 text-[#5250F7]" />
          <h2 className="section-title">Авто-сверка входящего УПД от HR-агентства</h2>
        </div>
        <p className="text-xs text-ink-500 mt-1">
          Загрузите <b>ZIP-архив из Контур.Диадока / от HR-агентства</b> или отдельный XML-файл (<code>ON_NSCHFDOPPR_*.xml</code>) — система сама найдёт УПД внутри архива и сверит часы, ставки и подразделения против подтверждённого табеля по агентствам.
        </p>
      </div>

      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          name="file"
          accept=".zip,.xml,application/zip,application/x-zip-compressed,text/xml,application/xml"
          required
          className="text-sm file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-ink-100 file:text-ink-800"
        />
        <button disabled={loading} className="btn-primary !py-2 !px-4 text-sm">
          <Upload className="w-4 h-4" />
          {loading ? "Сверяем…" : "Сверить УПД с табелем"}
        </button>
      </form>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {results.length > 0 && (
        <div className="space-y-5 pt-3 border-t border-ink-100">
          {isArchive && (
            <div className="text-xs text-ink-500">
              Из ZIP-архива обработано документов УПД: <b className="text-ink-900">{results.length}</b>
            </div>
          )}

          {results.map((result, idx) => (
            <div key={`${result.sourceFile ?? idx}-${result.upd.docNumber}`} className="space-y-3">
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
                <div className="text-sm space-y-1">
                  <div className="font-semibold">
                    УПД № {result.upd.docNumber} от {result.upd.docDate} · {result.upd.sellerName} (ИНН {result.upd.sellerInn})
                  </div>
                  {result.sourceFile && isArchive && (
                    <div className="text-[11px] opacity-70 font-mono">
                      Файл в архиве: {result.sourceFile}
                    </div>
                  )}
                  {result.status === "EXACT_MATCH" ? (
                    <div>
                      Совпадает копейка в копейку с табелем ({result.systemHours} ч · {result.systemTotalWithVat.toLocaleString("ru-RU")} ₽ с НДС). Можно подписывать в Диадоке!
                    </div>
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
          ))}
        </div>
      )}
    </section>
  );
}
