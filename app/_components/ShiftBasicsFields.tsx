"use client";

import { useState } from "react";
import { tasksFor } from "@/lib/data/position-tasks";

interface Values {
  positionId?: number;
  headcount?: number;
  title?: string;
  description?: string;
}

/**
 * Должность (из списка или свой вариант), количество, заголовок и описание.
 * Вместе, потому что выбор известной должности подставляет в описание типовые задачи.
 *
 * Тронутое руками описание не перезаписываем: подсказка не должна стирать
 * написанное.
 */
export function ShiftBasicsFields({
  positions,
  values = {},
}: {
  positions: { id: number; name: string }[];
  values?: Values;
}) {
  const initialPosName = values.positionId
    ? positions.find((p) => p.id === values.positionId)?.name ?? ""
    : "";

  const [positionName, setPositionName] = useState(initialPosName);
  const [description, setDescription] = useState(values.description ?? "");
  const [touched, setTouched] = useState(Boolean(values.description));

  const matchedPosition = positions.find(
    (p) => p.name.trim().toLowerCase() === positionName.trim().toLowerCase(),
  );

  function handlePositionChange(nextName: string) {
    setPositionName(nextName);
    if (touched) return;
    const presetTasks = tasksFor(nextName.trim());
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
            name="positionName"
            list="shift-positions-list"
            className="input"
            required
            placeholder="Выберите или введите (напр. Хостес, Официант)"
            value={positionName}
            onChange={(e) => handlePositionChange(e.target.value)}
          />
          <input
            type="hidden"
            name="positionId"
            value={matchedPosition ? String(matchedPosition.id) : ""}
          />
          <p className="text-[11px] text-black/45 mt-1">
            Можно выбрать из списка или вписать любую свою должность.
          </p>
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
