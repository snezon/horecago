"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { tasksFor } from "@/lib/data/position-tasks";
import { findSimilarPositions } from "@/lib/domain/position-match";

interface Values {
  positionId?: number;
  headcount?: number;
  title?: string;
  description?: string;
}

/**
 * Должность (из единого справочника с поиском и защитой от дублей),
 * количество, заголовок и описание.
 */
export function ShiftBasicsFields({
  positions,
  values = {},
  canManageCatalog = false,
}: {
  positions: { id: number; name: string }[];
  values?: Values;
  canManageCatalog?: boolean;
}) {
  const initialPosName = values.positionId
    ? positions.find((p) => p.id === values.positionId)?.name ?? ""
    : "";

  const [positionName, setPositionName] = useState(initialPosName);
  const [description, setDescription] = useState(values.description ?? "");
  const [touched, setTouched] = useState(Boolean(values.description));
  const posInputRef = useRef<HTMLInputElement>(null);

  const trimmed = positionName.trim();
  const matchedPosition = positions.find(
    (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  const similar =
    trimmed.length >= 2 && !matchedPosition
      ? findSimilarPositions(trimmed, positions)
      : [];

  useEffect(() => {
    const el = posInputRef.current;
    if (!el) return;
    if (trimmed.length > 0 && !matchedPosition) {
      el.setCustomValidity(
        "Выберите должность из справочника или создайте новую в разделе «Настройки → Справочники».",
      );
    } else {
      el.setCustomValidity("");
    }
  }, [trimmed, matchedPosition]);

  function selectPosition(name: string) {
    setPositionName(name);
    if (touched) return;
    const presetTasks = tasksFor(name.trim());
    if (presetTasks) {
      setDescription(presetTasks);
    }
  }

  return (
    <>
      <datalist id="shift-positions-list">
        {positions.map((p) => (
          <option key={p.id} value={p.name} />
        ))}
      </datalist>

      <div className="grid sm:grid-cols-[1fr,140px] gap-4">
        <div>
          <label className="label">Должность *</label>
          <input
            ref={posInputRef}
            name="positionName"
            list="shift-positions-list"
            className="input"
            required
            placeholder="Начните вводить или выберите из списка"
            value={positionName}
            onChange={(e) => selectPosition(e.target.value)}
          />
          <input
            type="hidden"
            name="positionId"
            value={matchedPosition ? String(matchedPosition.id) : ""}
          />

          {trimmed.length >= 2 && !matchedPosition && (
            <div className="mt-2 rounded-xl bg-[#EEF2FF]/70 border border-[#4F46E5]/20 px-3 py-2.5 text-xs space-y-2">
              {similar.length > 0 ? (
                <>
                  <div className="font-medium text-[#4338CA]">
                    Похожие должности в справочнике — выберите подходящую:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {similar.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => selectPosition(s.name)}
                        className="px-2.5 py-1 rounded-full bg-white border border-black/15 hover:border-[#4F46E5] text-xs font-medium text-[#111111] transition-colors"
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-black/70">
                  Должности «{trimmed}» пока нет в справочнике.
                </div>
              )}
              <div className="text-[11px] text-black/55">
                Создать новую должность:{" "}
                {canManageCatalog ? (
                  <Link
                    href="/hr/settings?tab=catalogs#positions"
                    className="font-medium text-[#4F46E5] hover:underline"
                  >
                    Настройки → Справочники
                  </Link>
                ) : (
                  <span className="font-medium text-[#111111]">
                    Настройки → Справочники
                  </span>
                )}
              </div>
            </div>
          )}

          {(!trimmed || matchedPosition) && (
            <p className="text-[11px] text-black/45 mt-1">
              Нет нужной должности? Создать должность:{" "}
              {canManageCatalog ? (
                <Link
                  href="/hr/settings?tab=catalogs#positions"
                  className="text-[#4F46E5] hover:underline"
                >
                  Настройки → Справочники
                </Link>
              ) : (
                <span>Настройки → Справочники</span>
              )}
            </p>
          )}
        </div>

        <div>
          <label className="label">Сколько нужно</label>
          <input
            name="headcount"
            type="number"
            min={1}
            defaultValue={values.headcount ?? 1}
            className="input"
            required
          />
        </div>
      </div>

      <div>
        <label className="label">Заголовок</label>
        <input
          name="title"
          className="input"
          required
          placeholder="Горничная, утренняя смена"
          defaultValue={values.title ?? ""}
        />
      </div>

      <div>
        <label className="label">Описание</label>
        <textarea
          name="description"
          className="input min-h-[120px]"
          required
          placeholder="Что делать, требования к опыту, что предлагаете..."
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setTouched(true);
          }}
        />
      </div>
    </>
  );
}
