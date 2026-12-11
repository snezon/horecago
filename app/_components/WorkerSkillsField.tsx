"use client";

import { useState } from "react";
import { WORKER_GRADES, parseWorkerGrade, type WorkerGrade } from "@/lib/domain/grades";

interface PositionItem {
  id: number;
  name: string;
}

interface InitialSkill {
  positionId: number;
  grade: string;
}

export function WorkerSkillsField({
  positions,
  initialSkills,
  helperText,
}: {
  positions: PositionItem[];
  initialSkills: InitialSkill[];
  helperText?: string;
}) {
  const [selected, setSelected] = useState<Record<number, WorkerGrade>>(() => {
    const map: Record<number, WorkerGrade> = {};
    for (const s of initialSkills) {
      map[s.positionId] = parseWorkerGrade(s.grade) ?? "NOVICE";
    }
    return map;
  });

  const toggle = (posId: number) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (posId in next) {
        delete next[posId];
      } else {
        next[posId] = "NOVICE";
      }
      return next;
    });
  };

  const changeGrade = (posId: number, grade: WorkerGrade) => {
    setSelected((prev) => ({ ...prev, [posId]: grade }));
  };

  return (
    <div id="skills-section" className="scroll-mt-24 space-y-2.5">
      <div>
        <label className="label mb-0.5">Специальности и ваш уровень опыта (грейд)</label>
        <p className="text-xs text-ink-500">
          {helperText ??
            "Выберите специальности и укажите свой опыт по каждой — от грейда зависит доступ к откликам на смены (можно быть Профи в одной и Новичком в другой)."}
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-2">
        {positions.map((p) => {
          const isChecked = p.id in selected;
          const currentGrade = selected[p.id] ?? "NOVICE";
          return (
            <div
              key={p.id}
              className={`rounded-xl border px-3 py-2.5 transition-colors space-y-2 ${
                isChecked
                  ? "border-[#111111]/35 bg-[#FAFAFB]"
                  : "border-ink-200 bg-white hover:border-ink-300"
              }`}
            >
              <label className="flex items-center gap-2.5 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  name="skills"
                  value={p.id}
                  checked={isChecked}
                  onChange={() => toggle(p.id)}
                  className="accent-ink-900 shrink-0"
                />
                <span className={isChecked ? "font-medium text-[#111111]" : "text-ink-700"}>
                  {p.name}
                </span>
              </label>

              {isChecked && (
                <div className="pl-6">
                  <select
                    name={`skillGrade_${p.id}`}
                    value={currentGrade}
                    onChange={(e) =>
                      changeGrade(p.id, parseWorkerGrade(e.target.value) ?? "NOVICE")
                    }
                    className="input !py-1.5 !text-xs !bg-white"
                    aria-label={`Грейд по специальности ${p.name}`}
                  >
                    {WORKER_GRADES.map((g) => (
                      <option key={g.value} value={g.value}>
                        {g.fullLabel}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
