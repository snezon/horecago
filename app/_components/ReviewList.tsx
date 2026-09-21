import { StarRating } from "./StarRating";
import { relativeDate } from "@/lib/datetime";
import type { VisibleReview } from "@/lib/domain/reviews";

export function ReviewList({ reviews }: { reviews: VisibleReview[] }) {
  if (reviews.length === 0) {
    return <div className="card text-center text-ink-500 py-8">Отзывов пока нет</div>;
  }

  return (
    <ul className="space-y-3">
      {reviews.map((r) => (
        <li key={r.id} className="card">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <StarRating value={r.rating} />
            <span className="text-xs text-ink-500">
              {r.shift.title} · {relativeDate(r.shift.shiftStart)}
            </span>
          </div>
          {r.text && <p className="text-sm text-ink-700 mt-2 whitespace-pre-wrap">{r.text}</p>}
        </li>
      ))}
    </ul>
  );
}
