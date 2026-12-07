"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { findSimilarPositions } from "@/lib/domain/position-match";
import { createPositionAction } from "./actions";

export function PositionCatalogForm({
  positions,
}: {
  positions: { id: number; name: string }[];
}) {
  const [name, setName] = useState("");
  const submittedRef = useRef(false);
  useEffect(() => {
    if (submittedRef.current) {
      submittedRef.current = false;
      setName("");
    }
  }, [positions.length]);
  const trimmed = name.trim();
  const exactMatch = positions.find(
    (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  const similar = exactMatch ? [] : findSimilarPositions(trimmed, positions);

  return (
    <div className="space-y-3">
      <form
        action={createPositionAction}
        onSubmit={() => {
          submittedRef.current = true;
        }}
        className="flex gap-2 flex-wrap"
      >
        <input
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          minLength={2}
          maxLength={80}
          placeholder="Новая должность (напр. Флорист, Декоратор)"
          className="input flex-1 min-w-[200px]"
        />
        <SubmitButton
          disabled={Boolean(exactMatch) || trimmed.length < 2}
          pendingLabel="Добавляем…"
          className="btn-primary !py-2 !px-4 text-sm disabled:opacity-50"
        >
          Добавить должность
        </SubmitButton>
      </form>

      {exactMatch && (
        <div className="rounded-xl bg-[#FEF3C7] px-3.5 py-2 text-xs text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Должность <b>«{exactMatch.name}»</b> уже есть в справочнике — дублировать не нужно.
          </span>
        </div>
      )}

      {!exactMatch && similar.length > 0 && (
        <div className="rounded-xl bg-[#EEF2FF]/70 border border-[#4F46E5]/20 px-3.5 py-2.5 text-xs text-[#111111] space-y-1">
          <div className="font-medium text-[#4338CA]">
            В справочнике уже есть похожие должности:
          </div>
          <div className="flex flex-wrap gap-1.5">
            {similar.map((s) => (
              <span
                key={s.id}
                className="px-2.5 py-0.5 rounded-full bg-white border border-black/[0.08] text-xs text-[#111111]"
              >
                {s.name}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-black/55">
            Чтобы не плодить синонимы и исполнители находили смены, лучше использовать существующую, если смысл совпадает.
          </p>
        </div>
      )}
    </div>
  );
}
