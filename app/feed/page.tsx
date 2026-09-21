import Link from "next/link";
import { prisma } from "@/lib/db";
import { plural } from "@/lib/domain/seats";
import { groupShiftsByDay, dayKey } from "@/lib/domain/feed-days";
import { ShiftCard } from "@/app/_components/ShiftCard";
import { FeedCalendar } from "@/app/_components/FeedCalendar";
import { parseLocalDateInput, relativeDate } from "@/lib/datetime";

export const dynamic = "force-dynamic";

const SHIFTS_LIMIT = 200;



export default async function FeedPage({
  searchParams,
}: {
  searchParams: { position?: string; date?: string; month?: string };
}) {
  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });
  const filter = searchParams.position ? Number(searchParams.position) : null;

  // Выбранная в календаре дата и показываемый месяц живут в строке запроса —
  // ссылку на конкретный день можно переслать, и она откроется тем же.
  const selectedDate = searchParams.date
    ? parseLocalDateInput(searchParams.date)
    : null;
  const selectedKey = selectedDate ? dayKey(selectedDate) : null;
  const month = searchParams.month
    ? (parseLocalDateInput(`${searchParams.month}-01`) ?? new Date())
    : (selectedDate ?? new Date());

  /** Ссылки календаря и фильтра должны сохранять всё остальное состояние. */
  function hrefFor(next: { position?: string | null; date?: string | null; month?: string }) {
    const params = new URLSearchParams();
    const position = next.position === undefined ? searchParams.position : next.position;
    const date = next.date === undefined ? selectedKey : next.date;
    if (position) params.set("position", String(position));
    if (date) params.set("date", date);
    if (next.month) params.set("month", next.month);
    const query = params.toString();
    return query ? `/feed?${query}` : "/feed";
  }

  const now = new Date();
  const shifts = await prisma.shift.findMany({
    where: {
      status: "OPEN",
      // Только будущее: смена, у которой время начала прошло, сгорела и
      // никого уже не наймёт — в ленте ей делать нечего.
      shiftStart: { gt: now },
      ...(filter ? { positionId: filter } : {}),
    },
    orderBy: { shiftStart: "asc" },
    include: { position: true, hr: { include: { hrProfile: true } } },
    take: SHIFTS_LIMIT,
  });

  // Счётчики календаря считаются по тем же условиям, что и лента: выбранная
  // профессия должна быть видна и в нём, иначе календарь обещает смены,
  // которых при этом фильтре нет.
  const counts = new Map<string, number>();
  for (const shift of shifts) {
    const key = dayKey(shift.shiftStart);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const days = selectedKey
    ? [
        {
          key: selectedKey,
          label: relativeDate(selectedDate!),
          shifts: shifts.filter((s) => dayKey(s.shiftStart) === selectedKey),
        },
      ]
    : groupShiftsByDay(shifts, now);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-ink-900 mb-1">Открытые смены</h1>
        <p className="text-ink-500">
          {shifts.length} {plural(shifts.length, "смена", "смены", "смен")} впереди
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href={hrefFor({ position: null })} className={!filter ? "chip-active" : "chip-default"}>
          Все
        </Link>
        {positions.map((p) => (
          <Link
            key={p.id}
            href={hrefFor({ position: String(p.id) })}
            className={filter === p.id ? "chip-active" : "chip-default"}
          >
            {p.name}
          </Link>
        ))}
      </div>

      {selectedKey && (
        <div className="flex items-center gap-3 flex-wrap text-sm">
          <span className="text-ink-700">
            Смены на <b className="text-ink-900">{relativeDate(selectedDate!)}</b>
          </span>
          <Link href={hrefFor({ date: null })} className="btn-ghost !py-1 !px-2 text-xs">
            Показать ближайшую неделю
          </Link>
        </div>
      )}

      {days.every((d) => d.shifts.length === 0) ? (
        <div className="card text-center text-ink-500 py-12">
          {selectedKey
            ? "В этот день смен нет"
            : "На ближайшую неделю смен нет — посмотрите в календаре ниже"}
        </div>
      ) : (
        <div className="grid lg:grid-cols-3 gap-6 items-start">
          {days.map((day) => (
            <section key={day.key}>
              <h2 className="section-title mb-3">
                {day.label}
                <span className="text-ink-400 font-normal"> · {day.shifts.length}</span>
              </h2>
              <ul className="space-y-4">
                {day.shifts.map((s) => (
                  <li key={s.id}>
                    <ShiftCard shift={s} now={now} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <section>
        <h2 className="section-title mb-3">Календарь</h2>
        <FeedCalendar
          month={month}
          counts={counts}
          selected={selectedKey}
          hrefFor={(p) => hrefFor(p)}
        />
      </section>

      {shifts.length === SHIFTS_LIMIT && (
        <p className="text-sm text-ink-500">Показаны первые {SHIFTS_LIMIT} — уточните фильтр</p>
      )}
    </div>
  );
}
