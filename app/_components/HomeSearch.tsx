import { Search } from "lucide-react";

/**
 * Поиск подработки на главной. Отправляет в ленту: там живут результаты,
 * полоса дат и всё остальное. Держать два разных поиска в двух местах значит
 * обречь их разойтись.
 */
export function HomeSearch({
  positions,
}: {
  positions: { id: number; name: string }[];
}) {
  return (
    <form action="/feed" method="get" className="card">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <div>
          <label className="label">Город</label>
          <input name="city" className="input" placeholder="Москва" autoComplete="address-level2" />
        </div>
        <div>
          <label className="label">Профессия</label>
          <select name="position" className="input" defaultValue="">
            <option value="">Любая</option>
            {positions.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Оплата от, ₽</label>
          <input name="from" type="number" min={0} step={100} className="input" placeholder="3000" />
        </div>
        <div>
          <label className="label">до, ₽</label>
          <input name="to" type="number" min={0} step={100} className="input" placeholder="10000" />
        </div>
        <button className="btn-primary w-full !py-3">
          <Search className="w-4 h-4" /> Найти
        </button>
      </div>
      <p className="text-xs text-ink-500 mt-3">
        Дни, когда вы готовы работать, выберете на следующем шаге.
      </p>
    </form>
  );
}
