import type { Metadata } from "next";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { plural } from "@/lib/domain/seats";
import { groupShiftsByDay, dayKey } from "@/lib/domain/feed-days";
import {
  parseSelectedDates,
  availableDays,
  shiftWhere,
} from "@/lib/domain/date-filter";
import { formatDistanceKm, haversineDistanceKm } from "@/lib/domain/geo";
import { ShiftCard } from "@/app/_components/ShiftCard";
import { ShiftFilters } from "@/app/_components/ShiftFilters";
import { relativeDate, parseLocalDateInput } from "@/lib/datetime";
import { checkGradeEligibility } from "@/lib/domain/grades";
import { overlaps } from "@/lib/domain/availability";
import { netRateForProvider, PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance";

export const metadata: Metadata = {
  title: "Открытые смены в отелях и ресторанах — поиск подработки",
  description:
    "Актуальные свободные смены в отелях и ресторанах для самозанятых и ИП: горничные, официанты, повара, стюарды, ресепшн. Прозрачная чистая оплата на руки и автовыплата по СБП сразу после смены.",
  alternates: { canonical: "https://horecago.tech/feed" },
};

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
    sort?: string;
  };
}) {
  const [user, positions] = await Promise.all([
    getCurrentUser(),
    prisma.position.findMany({ orderBy: { id: "asc" } }),
  ]);

  const [workerSkills, workerHiredApps] =
    user?.role === "WORKER"
      ? await Promise.all([
          prisma.workerSkill.findMany({
            where: { workerId: user.id },
            select: { positionId: true, grade: true },
          }),
          prisma.application.findMany({
            where: {
              workerId: user.id,
              status: "HIRED",
              shift: { status: { not: "CANCELLED" }, shiftEnd: { gt: new Date() } },
            },
            select: {
              shift: { select: { id: true, title: true, shiftStart: true, shiftEnd: true } },
            },
          }),
        ])
      : [[], []];
  const workerGradeByPosition = new Map(workerSkills.map((s) => [s.positionId, s.grade]));
  const hiredShifts = workerHiredApps.map((a) => a.shift);

  const rawPos = searchParams.position ? Number(searchParams.position) : NaN;
  const positionId = Number.isInteger(rawPos) && rawPos > 0 ? rawPos : null;
  const city = (searchParams.city ?? "").trim();
  const rawFrom = searchParams.from ? Number(searchParams.from) : NaN;
  const rawTo = searchParams.to ? Number(searchParams.to) : NaN;
  const payFrom = Number.isFinite(rawFrom) && rawFrom >= 0 ? Math.round(rawFrom) : null;
  const payTo = Number.isFinite(rawTo) && rawTo >= 0 ? Math.round(rawTo) : null;
  const showNetPrice = user?.role !== "HR";
  const dbPayFrom =
    showNetPrice && payFrom !== null
      ? Math.ceil((payFrom * 100) / (100 - PLATFORM_COMMISSION_PCT))
      : payFrom;
  const dbPayTo =
    showNetPrice && payTo !== null
      ? Math.floor((payTo * 100) / (100 - PLATFORM_COMMISSION_PCT))
      : payTo;
  const dates = parseSelectedDates(searchParams.dates);
  const workerHomeLat = user?.workerProfile?.homeLat ?? null;
  const workerHomeLng = user?.workerProfile?.homeLng ?? null;
  const hasHomeAddress = Boolean(user?.workerProfile?.homeAddress?.trim());
  const hasHomeGeo = workerHomeLat !== null && workerHomeLng !== null;
  const sortMode = searchParams.sort === "near" && hasHomeGeo ? "near" : "date";

  const now = new Date();

  // Полоса дат показывает дни по фильтру БЕЗ учёта самих дат: иначе, выбрав
  // среду, человек терял из виду все остальные дни и не мог добавить второй.
  const forDays = await prisma.shift.findMany({
    where: shiftWhere({ city, positionId, payFrom: dbPayFrom, payTo: dbPayTo }, now),
    orderBy: { shiftStart: "asc" },
    select: { shiftStart: true, shiftEnd: true, kind: true },
    take: SHIFTS_LIMIT,
  });
  const days = availableDays(forDays, now);

  const rawShifts = await prisma.shift.findMany({
    where: shiftWhere({ city, positionId, payFrom: dbPayFrom, payTo: dbPayTo, dates }, now),
    orderBy: { shiftStart: "asc" },
    include: {
      position: true,
      org: { select: { name: true, lat: true, lng: true } },
      hr: { include: { hrProfile: true } },
    },
    take: SHIFTS_LIMIT,
  });

  const shifts = rawShifts.map((s) => {
    const sLat = s.lat ?? s.org?.lat ?? null;
    const sLng = s.lng ?? s.org?.lng ?? null;
    let distanceKm: number | null = null;
    let distanceLabel: string | null = null;
    if (hasHomeGeo && sLat !== null && sLng !== null) {
      distanceKm = haversineDistanceKm(workerHomeLat!, workerHomeLng!, sLat, sLng);
      distanceLabel = formatDistanceKm(distanceKm);
    }
    let gradeLockedLabel: string | null = null;
    if (user?.role === "WORKER") {
      const conflict = hiredShifts.find(
        (h) => h.id !== s.id && overlaps(s.shiftStart, s.shiftEnd, h.shiftStart, h.shiftEnd),
      );
      if (conflict) {
        gradeLockedLabel = `Наложение по времени со сменой «${conflict.title}»`;
      } else if (s.requiredGrade) {
        const check = checkGradeEligibility(s.requiredGrade, workerGradeByPosition.get(s.positionId));
        if (!check.allowed && check.required) {
          gradeLockedLabel =
            check.reason === "MISSING_SKILL"
              ? `Отклик закрыт: укажите грейд «${check.required.label}» в профиле`
              : `Отклик закрыт: нужен грейд «${check.required.label}» (${check.required.experience})`;
        }
      }
    }
    return {
      ...s,
      payment: showNetPrice ? netRateForProvider(s.payment) : s.payment,
      distanceKm,
      distanceLabel,
      gradeLockedLabel,
    };
  });

  const nearestShifts =
    sortMode === "near"
      ? [...shifts].sort((a, b) => {
          if (a.distanceKm !== null && b.distanceKm !== null) {
            return a.distanceKm - b.distanceKm;
          }
          if (a.distanceKm !== null) return -1;
          if (b.distanceKm !== null) return 1;
          return a.shiftStart.getTime() - b.shiftStart.getTime();
        })
      : [];

  // Выбранные дни показываем целиком, даже дальние. Без выбора — ближайшая
  // неделя: дальше человек уходит через полосу дат.
  const groups =
    sortMode === "near"
      ? []
      : dates.length > 0
        ? dates
            .map((key) => {
              const list = shifts.filter((s) => {
                if (dayKey(s.shiftStart) === key) return true;
                if (s.kind === "DAILY") {
                  const startKey = dayKey(s.shiftStart);
                  const endKey = dayKey(new Date(Math.max(s.shiftStart.getTime(), s.shiftEnd.getTime() - 1)));
                  return startKey <= key && key <= endKey;
                }
                return false;
              });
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
      sort: sortMode === "near" ? "near" : "",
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-ink-900 mb-1">Открытые смены</h1>
          <p className="text-ink-500">
            {shifts.length} {plural(shifts.length, "смена", "смены", "смен")} по вашему фильтру
          </p>
        </div>

        {hasHomeGeo ? (
          <div className="inline-flex items-center gap-4 border-b border-black/[0.08] self-start sm:self-auto">
            <Link
              href={href({ sort: "" })}
              className={`pb-2 text-sm -mb-px border-b-2 transition-colors ${
                sortMode === "date"
                  ? "border-[#111111] text-[#111111] font-medium"
                  : "border-transparent text-black/45 hover:text-[#111111]"
              }`}
            >
              По дате
            </Link>
            <Link
              href={href({ sort: "near" })}
              className={`inline-flex items-center gap-1.5 pb-2 text-sm -mb-px border-b-2 transition-colors ${
                sortMode === "near"
                  ? "border-[#111111] text-[#111111] font-medium"
                  : "border-transparent text-black/45 hover:text-[#111111]"
              }`}
            >
              <MapPin className="w-3.5 h-3.5 text-[#5250F7]" />
              Ближайшие ко мне
            </Link>
          </div>
        ) : user?.role === "WORKER" && !hasHomeAddress ? (
          <Link
            href="/profile"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4F46E5] hover:underline self-start sm:self-auto"
          >
            <MapPin className="w-3.5 h-3.5" />
            Укажите адрес дома в профиле, чтобы видеть ближайшие смены
          </Link>
        ) : null}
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
          sort: sortMode === "near" ? "near" : "",
        }}
        days={days}
        hrefForDate={(next) => href({ dates: next.join(",") })}
        resetHref="/feed"
      />

      {sortMode === "near" ? (
        nearestShifts.length === 0 ? (
          <div className="card text-center text-ink-500 py-12">
            Под этот фильтр смен нет — попробуйте убрать часть условий
          </div>
        ) : (
          <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
            {nearestShifts.map((s) => (
              <li key={s.id}>
                <ShiftCard shift={s} now={now} />
              </li>
            ))}
          </ul>
        )
      ) : groups.length === 0 ? (
        <div className="card text-center text-ink-500 py-12">
          {shifts.length > 0
            ? hasHomeGeo
              ? "Все найденные смены начинаются позже ближайших 7 дней — выберите дату в полосе выше или переключитесь на «Ближайшие ко мне»."
              : "Все найденные смены начинаются позже ближайших 7 дней — выберите дату в полосе выше."
            : "Под этот фильтр смен нет — попробуйте убрать часть условий"}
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
