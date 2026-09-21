import Link from "next/link";
import { MapPin, Wallet, Building2, Calendar, Users, Flame } from "lucide-react";
import { prisma } from "@/lib/db";
import { plural, seatsLabelForWorker } from "@/lib/domain/seats";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";
import { groupShiftsByDay, urgency } from "@/lib/domain/feed-days";

export const dynamic = "force-dynamic";

const SHIFTS_LIMIT = 200;



export default async function FeedPage({ searchParams }: { searchParams: { position?: string } }) {
  const positions = await prisma.position.findMany({ orderBy: { id: "asc" } });
  const filter = searchParams.position ? Number(searchParams.position) : null;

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

  const days = groupShiftsByDay(shifts, now);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-ink-900 mb-1">Открытые смены</h1>
        <p className="text-ink-500">{shifts.length} {plural(shifts.length, "смена", "смены", "смен")} в HoReCa</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href="/feed" className={!filter ? "chip-active" : "chip-default"}>
          Все
        </Link>
        {positions.map((p) => (
          <Link
            key={p.id}
            href={`/feed?position=${p.id}`}
            className={filter === p.id ? "chip-active" : "chip-default"}
          >
            {p.name}
          </Link>
        ))}
      </div>

      {shifts.length === 0 ? (
        <div className="card text-center text-ink-500 py-12">
          По выбранному фильтру открытых смен нет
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

      {shifts.length === SHIFTS_LIMIT && (
        <p className="text-sm text-ink-500">Показаны первые {SHIFTS_LIMIT} — уточните фильтр</p>
      )}
    </div>
  );
}
