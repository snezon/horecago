"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { submitReview } from "@/app/reviews/actions";
import { SubmitButton } from "@/app/_components/SubmitButton";

/**
 * Звёзды кликом — чтобы отзыв писался за пару секунд. Текст необязателен:
 * требовать его значит не получить вовсе ни оценки, ни текста.
 */
export function ReviewForm({
  shiftId,
  subjectLabel,
  targetWorkerId,
}: {
  shiftId: string;
  subjectLabel: string;
  targetWorkerId?: string;
}) {
  const [rating, setRating] = useState(0);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      action={async (fd) => {
        setError(null);
        try {
          const res = await submitReview(fd);
          if (res && !res.ok) {
            setError(res.error ?? "Не удалось сохранить отзыв.");
          }
        } catch {
          setError("Ошибка сети — не удалось отправить отзыв. Попробуйте ещё раз.");
        }
      }}
      className="card space-y-3"
    >
      <div className="font-semibold text-ink-900">Оцените: {subjectLabel}</div>
      {error && (
        <div className="rounded-xl bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]">{error}</div>
      )}
      <input type="hidden" name="shiftId" value={shiftId} />
      {targetWorkerId && <input type="hidden" name="targetWorkerId" value={targetWorkerId} />}
      <input type="hidden" name="rating" value={rating} />

      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => setRating(i)}
            aria-label={`${i} из 5`}
            className="p-1"
          >
            <Star
              className={`w-7 h-7 ${i <= rating ? "fill-accent-400 text-accent-400" : "text-ink-300"}`}
            />
          </button>
        ))}
      </div>

      <textarea
        name="text"
        className="input min-h-[80px]"
        placeholder="Пара слов — необязательно"
      />

      <p className="text-xs text-ink-500">
        Отзыв появится, когда оценят обе стороны или через 7 дней. До этого его
        никто не увидит.
      </p>

      <SubmitButton className="btn-primary" disabled={rating === 0} pendingLabel="Отправляем…">
        Отправить отзыв
      </SubmitButton>
    </form>
  );
}
