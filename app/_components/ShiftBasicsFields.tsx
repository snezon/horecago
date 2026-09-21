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
 * Должность, количество, заголовок и описание. Вместе, потому что выбор
 * должности подставляет в описание типовые задачи.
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
  const [description, setDescription] = useState(values.description ?? "");
  const [touched, setTouched] = useState(Boolean(values.description));

  function pickPosition(name: string) {
    if (touched) return;
    setDescription(tasksFor(name));
  }

  return (
    <>
      <div className="grid sm:grid-cols-[1fr,140px] gap-4">
        <div>
          <label className="label">Должность</label>
          <select
            name="positionId"
            className="input"
            required
            defaultValue={values.positionId ? String(values.positionId) : undefined}
            onChange={(e) => pickPosition(e.target.selectedOptions[0]?.text ?? "")}
          >
            {positions.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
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
