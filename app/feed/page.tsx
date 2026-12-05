import { prisma } from "@/lib/db";
import { plural } from "@/lib/domain/seats";
import { groupShiftsByDay, dayKey } from "@/lib/domain/feed-days";
import {
  parseSelectedDates,
  availableDays,
  shiftWhere,
} from "@/lib/domain/date-filter";
import { ShiftCard } from "@/app/_components/ShiftCard";
import { ShiftFilters } from "@/app/_components/ShiftFilters";
import { relativeDate, parseLocalDateInput } from "@/lib/datetime";

export const dynamic = "force-dynamic";

const SHIFTS_LIMIT = 200;

export default async function FeedPage({
  searchParams,
}: {
  searchParams: {
    position?: string;
    city?: string;
    from?: string;
    to?: string;
    dates?: string;
  };
}) {
  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });

  const positionId = searchParams.position ? Number(searchParams.position) : null;
  const city = (searchParams.city ?? "").trim();
  const payFrom = searchParams.from ? Number(searchParams.from) : null;
  const payTo = searchParams.to ? Number(searchParams.to) : null;
  const dates = parseSelectedDates(searchParams.dates);

  const now = new Date();

  // Полоса дат показывает дни по фильтру БЕЗ учёта самих дат: иначе, выбрав
  // среду, человек терял из виду все остальные дни и не мог добавить второй.
  const forDays = await prisma.shift.findMany({
    where: shiftWhere({ city, positionId, payFrom, payTo }, now),
    orderBy: { shiftStart: "asc" },
    select: { shiftStart: true },
    take: SHIFTS_LIMIT,
  });
  const days = availableDays(forDays, now);

  const shifts = await prisma.shift.findMany({
    where: shiftWhere({ city, positionId, payFrom, payTo, dates }, now),
    orderBy: { shiftStart: "asc" },
    include: { position: true, hr: { include: { hrProfile: true } } },
    take: SHIFTS_LIMIT,
  });

  // Выбранные дни показываем целиком, даже дальние. Без выбора — ближайшая
  // неделя: дальше человек уходит через полосу дат.
  const groups =
    dates.length > 0
      ? dates
          .map((key) => {
            const list = shifts.filter((s) => dayKey(s.shiftStart) === key);
            const date = parseLocalDateInput(key);
            return { key, label: date ? relativeDate(date) : key, shifts: list };
          })
          .filter((g) => g.shifts.length > 0)
      : groupShiftsByDay(shifts, now);

  function href(next: Partial<Record<string, string>>) {
    const params = new URLSearchParams();
    const merged = {
      city,
      position: positionId ? String(positionId) : "",
      from: searchParams.from ?? "",
      to: searchParams.to ?? "",
      dates: dates.join(","),
      ...next,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value) params.set(key, value);
    }
    const query = params.toString();
    return query ? `/feed?${query}` : "/feed";
  }

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-10 pb-10 space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-ink-900 mb-1">Открытые смены</h1>
        <p className="text-ink-500">
          {shifts.length} {plural(shifts.length, "смена", "смены", "смен")} по вашему фильтру
        </p>
      </div>

      <ShiftFilters
        action="/feed"
        positions={positions}
        values={{
          city,
          positionId,
          payFrom: searchParams.from ?? "",
          payTo: searchParams.to ?? "",
          dates,
        }}
        days={days}
        hrefForDate={(next) => href({ dates: next.join(",") })}
        resetHref="/feed"
      />

      {groups.length === 0 ? (
        <div className="card text-center text-ink-500 py-12">
          Под этот фильтр смен нет — попробуйте убрать часть условий
        </div>
      ) : (
        <div className="grid lg:grid-cols-3 gap-6 items-start">
          {groups.map((group) => (
            <section key={group.key}>
              <h2 className="section-title mb-3">
                {group.label}
                <span className="text-ink-400 font-normal"> · {group.shifts.length}</span>
              </h2>
              <ul className="space-y-4">
                {group.shifts.map((s) => (
                  <li key={s.id}>
                    <ShiftCard shift={s} now={now} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {shifts.length === SHIFTS_LIMIT && (
        <p className="text-sm text-ink-500">
          Показаны первые {SHIFTS_LIMIT} — уточните фильтр
        </p>
      )}
    </div>
  );
}
