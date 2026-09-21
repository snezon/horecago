/**
 * Рейтинг — взвешенное среднее с тремя стартовыми пятёрками.
 *
 * Требование владельца продукта: у новых пятёрка, снижается после отзывов.
 * Приор выполняет его буквально и заодно убирает обрыв: один случайный отзыв
 * не роняет человека в единицу, а систематически плохая работа уводит рейтинг
 * вниз неотвратимо.
 */
export const RATING_PRIOR_COUNT = 3;
export const RATING_PRIOR_VALUE = 5;

/**
 * Невыход входит в рейтинг как оценка «1»: смена с невыходом отзывов не
 * порождает вовсе, и без этого самый тяжёлый проступок не оставлял бы следа.
 */
export function computeRating(sum: number, count: number, noShows = 0): number {
  return (
    (RATING_PRIOR_VALUE * RATING_PRIOR_COUNT + sum + noShows) /
    (RATING_PRIOR_COUNT + count + noShows)
  );
}

/** «4,3» — один знак после запятой, как принято в русской записи. */
export function formatRating(value: number): string {
  return value.toFixed(1).replace(".", ",");
}
