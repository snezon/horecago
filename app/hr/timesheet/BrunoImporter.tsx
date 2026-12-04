"use client";

import { useState } from "react";
import { Upload, AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { BrunoShiftRow } from "@/lib/domain/bruno";

interface BrunoImportResponse {
  employeeSummary: Array<{
    employeeName: string;
    role: string;
    shiftsCount: number;
    totalMinutes: number;
    totalLabel: string;
    remarks: string;
  }>;
  shifts: Array<
    BrunoShiftRow & {
      matchedAppId: string | null;
      matchedShiftTitle: string | null;
      applied: boolean;
    }
  >;
  totalReportedMinutes: number;
  anomalyCount: number;
  cleanMinutes: number;
  matchedCount: number;
  appliedCount: number;
}

function fmtHm(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} ч ${String(m).padStart(2, "0")} мин`;
}

export function BrunoImporter() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<BrunoImportResponse | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>, applyClean: boolean) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    if (applyClean) fd.set("applyClean", "1");

    setLoading(true);
    try {
      const res = await fetch("/api/hr/import-bruno", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) setError(json.error || "Ошибка разбора файла Bruno");
      else setData(json);
    } catch {
      setError("Не удалось загрузить файл");
    } finally {
      setLoading(false);
    }
  }

  const savedMinutes = data ? data.totalReportedMinutes - data.cleanMinutes : 0;

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="section-title">Импорт и аудит выгрузки Bruno (.xlsx)</h2>
        <p className="text-xs text-ink-500 mt-1">
          Загрузите Excel-файл из Bruno (листы «Табель учета рабочего времени» и «Смены сотрудников»). Система мгновенно отловит забытые чекауты (21+ ч / 24 ч), 1-минутные отметки и сопоставит чистые смены с табелем.
        </p>
      </div>

      <form
        onSubmit={(e) => submit(e, false)}
        className="flex flex-wrap items-center gap-3"
      >
        <input
          type="file"
          name="file"
          accept=".xlsx"
          required
          className="text-sm file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-ink-100 file:text-ink-800"
        />
        <button disabled={loading} className="btn-secondary !py-2 !px-4 text-sm">
          <Upload className="w-4 h-4" />
          {loading ? "Анализируем..." : "Проверить файл Bruno на аномалии"}
        </button>
      </form>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {data && (
        <div className="space-y-4 pt-3 border-t border-ink-100">
          <div className="grid sm:grid-cols-4 gap-3 text-sm">
            <div className="p-3 rounded-xl bg-ink-50 border border-ink-200/70">
              <div className="text-[11px] uppercase text-ink-500">В файле Bruno</div>
              <div className="font-bold text-ink-900 mt-0.5">{fmtHm(data.totalReportedMinutes)}</div>
              <div className="text-xs text-ink-400">{data.shifts.length} смен</div>
            </div>
            <div className="p-3 rounded-xl bg-red-50 border border-red-200">
              <div className="text-[11px] uppercase text-red-700">Найдено аномалий</div>
              <div className="font-bold text-red-900 mt-0.5">{data.anomalyCount} смен</div>
              <div className="text-xs text-red-700">риск приписки: {fmtHm(savedMinutes)}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] uppercase text-emerald-700">Чистое время без аномалий</div>
              <div className="font-bold text-emerald-900 mt-0.5">{fmtHm(data.cleanMinutes)}</div>
            </div>
            <div className="p-3 rounded-xl bg-ink-50 border border-ink-200/70">
              <div className="text-[11px] uppercase text-ink-500">Совпало со сменами отеля</div>
              <div className="font-bold text-ink-900 mt-0.5">{data.matchedCount} из {data.shifts.length}</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left uppercase text-ink-500 border-b border-ink-100">
                  <th className="py-2 pr-2">Дата</th>
                  <th className="py-2 pr-2">Сотрудник</th>
                  <th className="py-2 pr-2">Точка</th>
                  <th className="py-2 pr-2">Время</th>
                  <th className="py-2 pr-2">Длит.</th>
                  <th className="py-2">Проверка аномалий</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {data.shifts.map((s) => {
                  const hasErr = s.anomalies.some((a) => a.severity === "error");
                  return (
                    <tr key={s.rowNumber} className={hasErr ? "bg-red-50/60" : ""}>
                      <td className="py-2 pr-2 whitespace-nowrap font-medium">{s.dateRu}</td>
                      <td className="py-2 pr-2 whitespace-nowrap">{s.employeeName}</td>
                      <td className="py-2 pr-2 text-ink-600">
                        {s.startLocation}
                        {s.endLocation && s.endLocation !== s.startLocation ? ` → ${s.endLocation}` : ""}
                      </td>
                      <td className="py-2 pr-2 whitespace-nowrap">
                        {s.startTime}–{s.endTime}
                      </td>
                      <td className="py-2 pr-2 whitespace-nowrap font-semibold">
                        {s.durationLabel}
                      </td>
                      <td className="py-2">
                        {s.anomalies.length === 0 ? (
                          <span className="badge-success inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Чисто
                          </span>
                        ) : (
                          <div className="space-y-1">
                            {s.anomalies.map((an, i) => (
                              <div
                                key={i}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium mr-1 ${
                                  an.severity === "error"
                                    ? "bg-red-100 text-red-900"
                                    : "bg-amber-100 text-amber-900"
                                }`}
                              >
                                {an.severity === "error" ? (
                                  <ShieldAlert className="w-3 h-3" />
                                ) : (
                                  <AlertTriangle className="w-3 h-3" />
                                )}
                                {an.label}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
