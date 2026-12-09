import { StarRating } from "./StarRating";
import { formatRating } from "@/lib/domain/rating";
import { plural } from "@/lib/domain/seats";
import type { Reputation } from "@/lib/domain/reputation";

/**
 * Рейтинг всегда с числом отзывов: «5,0» без единого отзыва не должно
 * читаться как заслуженная пятёрка.
 */
export function ReputationCard({
  reputation,
  showNoShows,
  shiftsLabel = "Смен отработано",
  shiftsCountOverride,
}: {
  reputation: Reputation;
  showNoShows?: boolean;
  shiftsLabel?: string;
  shiftsCountOverride?: number;
}) {
  const { rating, reviewCount, shiftsDone, noShows } = reputation;
  const shownShifts = shiftsCountOverride ?? shiftsDone;

  return (
    <div className="card">
      <div className="flex items-center gap-3 flex-wrap">
        <StarRating value={rating} big />
        <span className="text-2xl font-bold text-ink-900">{formatRating(rating)}</span>
        <span className="text-sm text-ink-500">
          {reviewCount === 0
            ? "отзывов пока нет"
            : `${reviewCount} ${plural(reviewCount, "отзыв", "отзыва", "отзывов")}`}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-600 mt-3">
        <span>
          {shiftsLabel}: <b className="text-ink-900">{shownShifts}</b>
        </span>
        {showNoShows && (
          <span>
            Невыходов:{" "}
            <b className={noShows > 0 ? "text-red-600" : "text-ink-900"}>{noShows}</b>
          </span>
        )}
      </div>
    </div>
  );
}
