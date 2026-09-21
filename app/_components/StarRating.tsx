import { Star } from "lucide-react";

/** Показ оценки. Число отзывов рядом обязательно: «5,0» без отзывов — не заслуга. */
export function StarRating({ value, big }: { value: number; big?: boolean }) {
  const full = Math.round(value);
  const size = big ? "w-5 h-5" : "w-4 h-4";
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`${size} ${i <= full ? "fill-accent-400 text-accent-400" : "text-ink-300"}`}
        />
      ))}
    </span>
  );
}
