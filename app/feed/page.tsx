import Link from "next/link";
import { MapPin, Wallet, Building2, Calendar, Users, Flame } from "lucide-react";
import { prisma } from "@/lib/db";
import { plural, seatsLabelForWorker } from "@/lib/domain/seats";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";
import { groupShiftsByDay, urgency, dayKey } from "@/lib/domain/feed-days";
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
                    <Link href={`/shift/${s.id}`} className="card-interactive block h-full cursor-pointer">
                      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
                        <span className="badge-neutral">{s.position.name}</span>
                        <div className="flex items-center gap-1.5">
                          {urgency(s, now) === "SOON" && (
                            <span className="badge-warning">
                              <Flame className="w-3 h-3" /> Скоро
                            </span>
                          )}
                          <span className="badge-warning">
                            <Users className="w-3 h-3" /> {seatsLabelForWorker(s.headcount, s.hiredCount)}
                          </span>
                        </div>
                      </div>
                      <h3 className="font-semibold text-lg text-ink-900 leading-snug mb-3">{s.title}</h3>
                      <div className="space-y-1.5 text-sm">
                        <div className="flex items-center gap-2 text-ink-900 font-medium">
                          <Calendar className="w-4 h-4 text-accent-500 shrink-0" />
                          {whenSummary(s)}
                        </div>
                        <div className="flex items-center gap-2 text-ink-900 font-semibold">
                          <Wallet className="w-4 h-4 text-accent-500 shrink-0" />
                          {paymentSummary(s)} {s.paymentNote ?? ""}
                        </div>
                        <div className="flex items-center gap-2 text-ink-700 pt-1">
                          <Building2 className="w-4 h-4 text-ink-400 shrink-0" />
                          <span className="truncate">{s.hr.hrProfile?.hotelName}</span>
                        </div>
                        <div className="flex items-center gap-2 text-ink-500">
                          <MapPin className="w-4 h-4 text-ink-400 shrink-0" />
                          <span className="truncate">{s.address}</span>
                        </div>
                      </div>
                    </Link>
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
