import { prisma } from "@/lib/db";
import { busyWorkerIds } from "@/lib/domain/availability";
import { formatDistanceKm, haversineDistanceKm } from "@/lib/domain/geo";
import { sanitizeMetroInput, stationKey } from "@/lib/domain/metro-input";
import { cityKeyOf } from "@/lib/domain/city";
import { isMedBookExpired } from "@/lib/domain/med-book";
import { initialsOf } from "@/lib/format";

export interface RecommendedCandidate {
  id: string;
  name: string;
  initials: string;
  phone: string | null;
  city: string | null;
  homeAddress: string | null;
  metro: string | null;
  positions: string[];
  hasMedBook: boolean;
  hasInn: boolean;
  npdStatus: string | null;
  hasJump: boolean;
  sbStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE";
  isTop: boolean;
  avgRating: number | null;
  ratingsCount: number;
  shiftsCount: number;
  noShows: number;
  distanceKm: number | null;
  distanceLabel: string | null;
  matchScore: number;
  reasons: string[];
  source: "AGENCY" | "SELF_REGISTERED";
  agencyName: string | null;
  alreadyApplied: boolean;
}

export interface ShiftWorkerRecommendations {
  agencyCandidates: RecommendedCandidate[];
  selfRegisteredCandidates: RecommendedCandidate[];
}

function tokenizeAddress(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set();
  const stop = new Set(["г", "ул", "улица", "пр", "пр-кт", "проспект", "д", "дом", "к", "корп", "стр", "москва", "россия"]);
  return new Set(
    raw
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !stop.has(t)),
  );
}

function metroMatches(shiftMetro: string | null, workerMetro: string | null): boolean {
  if (!shiftMetro?.trim() || !workerMetro?.trim()) return false;
  const shiftSet = new Set(sanitizeMetroInput(shiftMetro).map(stationKey));
  return sanitizeMetroInput(workerMetro).some((s) => shiftSet.has(stationKey(s)));
}

export interface ShiftGeoTarget {
  id: string;
  positionId: number;
  positionName: string;
  city: string | null;
  cityKey: string | null;
  metro: string | null;
  address: string;
  lat: number | null;
  lng: number | null;
  orgId: string | null;
  shiftStart: Date;
  shiftEnd: Date;
}

/**
 * Считает гео-близость и релевантность сотрудника для конкретной смены.
 */
export function scoreCandidateForShift(
  shift: ShiftGeoTarget,
  worker: {
    city: string | null;
    cityKey: string | null;
    homeAddress: string | null;
    homeLat: number | null;
    homeLng: number | null;
    metro: string | null;
    positionIds: number[];
    hasMedBook: boolean;
    npdStatus: string | null;
    hasJump: boolean;
    sbStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE";
    isTop: boolean;
    avgRating: number | null;
    noShows: number;
  },
): {
  distanceKm: number | null;
  distanceLabel: string | null;
  score: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];
  let distanceKm: number | null = null;
  let distanceLabel: string | null = null;

  // 1. Точное расстояние по координатам адреса проживания и объекта
  if (
    shift.lat !== null &&
    shift.lng !== null &&
    worker.homeLat !== null &&
    worker.homeLng !== null
  ) {
    distanceKm = haversineDistanceKm(shift.lat, shift.lng, worker.homeLat, worker.homeLng);
    distanceLabel = formatDistanceKm(distanceKm);
    if (distanceKm <= 3) {
      score += 45;
      reasons.push(`Рядом · ${distanceLabel}`);
    } else if (distanceKm <= 7) {
      score += 34;
      reasons.push(`${distanceLabel} от объекта`);
    } else if (distanceKm <= 15) {
      score += 20;
      reasons.push(`${distanceLabel} от объекта`);
    } else if (distanceKm <= 30) {
      score += 8;
      reasons.push(`${distanceLabel}`);
    } else {
      score -= 10;
    }
  } else {
    // Фоллбек по метро, совпадению улицы/района и городу
    if (metroMatches(shift.metro, worker.metro)) {
      score += 28;
      reasons.push(`Метро рядом`);
    }
    const shiftTokens = tokenizeAddress(shift.address);
    const workerTokens = tokenizeAddress(worker.homeAddress);
    let overlap = false;
    for (const tok of workerTokens) {
      if (shiftTokens.has(tok)) {
        overlap = true;
        break;
      }
    }
    if (overlap) {
      score += 22;
      reasons.push("Тот же район");
    }
    const sCity = shift.cityKey || cityKeyOf(shift.city);
    const wCity = worker.cityKey || cityKeyOf(worker.city);
    if (sCity && wCity && sCity === wCity) {
      score += 12;
      if (reasons.length === 0 && worker.city) reasons.push(worker.city);
    }
  }

  // 2. Совпадение должности
  if (worker.positionIds.includes(shift.positionId)) {
    score += 26;
    reasons.push(shift.positionName);
  }

  // 3. Допуск СБ, документы, Jump/НПД
  if (worker.sbStatus === "APPROVED") {
    score += 16;
    reasons.push("Допущен СБ");
  }
  if (worker.isTop) {
    score += 12;
    reasons.push("Топ-лист");
  }
  if (worker.hasMedBook) {
    score += 8;
  }
  if (worker.npdStatus === "ACTIVE") {
    score += 8;
    reasons.push(worker.hasJump ? "Jump · НПД" : "НПД активен");
  } else if (worker.hasJump) {
    score += 6;
    reasons.push("В Jump");
  }

  // 4. Рейтинг и надёжность
  if (worker.avgRating !== null) {
    if (worker.avgRating >= 4.5) score += 12;
    else if (worker.avgRating >= 4.0) score += 6;
    else if (worker.avgRating < 3.5) score -= 12;
  }
  if (worker.noShows > 0) {
    score -= worker.noShows * 18;
  }

  return { distanceKm, distanceLabel, score, reasons: reasons.slice(0, 3) };
}

/**
 * Подбирает подходящих сотрудников для конкретной смены в 2 раздельных списка:
 * 1) `agencyCandidates` — сотрудники из пула агентства (или аккредитованных агентств отеля)
 * 2) `selfRegisteredCandidates` — свободные исполнители, зарегистрировавшиеся самостоятельно рядом
 */
export async function recommendWorkersForShift(params: {
  shiftId: string;
  agencyId?: string;
  orgId?: string | null;
  limitPerGroup?: number;
}): Promise<ShiftWorkerRecommendations> {
  const limit = params.limitPerGroup ?? 15;

  const shift = await prisma.shift.findUnique({
    where: { id: params.shiftId },
    include: {
      position: true,
      org: true,
      applications: {
        where: { status: { in: ["PENDING", "HIRED"] } },
        select: { workerId: true },
      },
    },
  });
  if (!shift) {
    return { agencyCandidates: [], selfRegisteredCandidates: [] };
  }

  // Явно переданный null отключает загрузку статусов СБ/TOP/ЧС чужого отеля
  const targetOrgId = params.orgId === undefined ? shift.orgId : params.orgId;
  const shiftLat = shift.lat ?? shift.org?.lat ?? null;
  const shiftLng = shift.lng ?? shift.org?.lng ?? null;
  const shiftCity = shift.city ?? shift.org?.city ?? null;
  const shiftCityKey = shift.cityKey ?? shift.org?.cityKey ?? cityKeyOf(shiftCity);

  const [busy, accreditedLinks] = await Promise.all([
    busyWorkerIds(shift.shiftStart, shift.shiftEnd, shift.id),
    !params.agencyId && targetOrgId
      ? prisma.hotelAgencyLink.findMany({
          where: { clientOrgId: targetOrgId, active: true },
          select: { agencyOrgId: true },
        })
      : Promise.resolve([]),
  ]);

  const appliedIds = new Set(shift.applications.map((a) => a.workerId));
  const agencyIdsSet = new Set(
    params.agencyId ? [params.agencyId] : accreditedLinks.map((l) => l.agencyOrgId),
  );

  const workerInclude = {
    workerProfile: {
      include: {
        skills: { include: { position: true } },
      },
    },
    representations: {
      where: { status: "ACTIVE" },
      include: { agency: { select: { id: true, name: true } } },
    },
    clearances: targetOrgId
      ? { where: { orgId: targetOrgId } }
      : { where: { orgId: "__NONE__" } },
    applications: {
      where: { status: "HIRED" },
      orderBy: { createdAt: "desc" as const },
      take: 30,
      select: { outcome: true, supervisorRating: true },
    },
    reviewsReceived: {
      where: { authorRole: "HR", publishedAt: { not: null } },
      orderBy: { createdAt: "desc" as const },
      take: 20,
      select: { rating: true },
    },
  };

  // Загружаем агентских и самозарегистрированных кандидатов РАЗДЕЛЬНЫМИ запросами (M-14),
  // чтобы рост самозарегистрированных пользователей в городе никогда не вытеснял проверенных сотрудников агентств.
  const [agencyWorkers, selfRegWorkers] = await Promise.all([
    agencyIdsSet.size > 0
      ? prisma.user.findMany({
          where: {
            role: "WORKER",
            ...(busy.size > 0 ? { id: { notIn: [...busy] } } : {}),
            representations: { some: { agencyId: { in: [...agencyIdsSet] }, status: "ACTIVE" } },
          },
          include: workerInclude,
          orderBy: { createdAt: "desc" },
          take: 250,
        })
      : Promise.resolve([]),
    prisma.user.findMany({
      where: {
        role: "WORKER",
        ...(busy.size > 0 ? { id: { notIn: [...busy] } } : {}),
        representations: { none: { status: "ACTIVE" } },
        consentedAt: { not: null },
        workerProfile: {
          is: {
            isLookingForWork: true,
            ...(shiftCityKey ? { OR: [{ cityKey: shiftCityKey }, { homeLat: { not: null } }] } : {}),
          },
        },
      },
      include: workerInclude,
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);
  const workers = [...agencyWorkers, ...selfRegWorkers];

  const target: ShiftGeoTarget = {
    id: shift.id,
    positionId: shift.positionId,
    positionName: shift.position.name,
    city: shiftCity,
    cityKey: shiftCityKey,
    metro: shift.metro,
    address: shift.address,
    lat: shiftLat,
    lng: shiftLng,
    orgId: targetOrgId,
    shiftStart: shift.shiftStart,
    shiftEnd: shift.shiftEnd,
  };

  const agencyCandidates: RecommendedCandidate[] = [];
  const selfRegisteredCandidates: RecommendedCandidate[] = [];

  for (const w of workers) {
    const p = w.workerProfile;
    const clearances = w.clearances;
    // ЧС или отказ СБ в этом отеле исключаем из рекомендаций
    if (clearances.some((c) => c.listStatus === "BLACKLIST" || c.sbStatus === "REJECTED")) {
      continue;
    }

    const nowMs = Date.now();
    const sbStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE" = clearances.some(
      (c) =>
        c.sbStatus === "APPROVED" &&
        (c.sbExpiresAt === null || c.sbExpiresAt.getTime() >= nowMs),
    )
      ? "APPROVED"
      : clearances.some(
            (c) =>
              c.sbStatus === "PENDING" ||
              (c.sbStatus === "APPROVED" &&
                c.sbExpiresAt !== null &&
                c.sbExpiresAt.getTime() < nowMs),
          )
        ? "PENDING"
        : "NONE";
    const isTop = clearances.some((c) => c.listStatus === "TOP");

    // Не суммируем supervisorRating + reviewsReceived дважды (confirmCheckoutAndRate пишет в оба поля)
    const reviewRatings = w.reviewsReceived.map((r) => r.rating);
    const supervisorRatings = w.applications
      .map((a) => a.supervisorRating)
      .filter((x): x is number => typeof x === "number" && x > 0);
    const scores = reviewRatings.length > 0 ? reviewRatings : supervisorRatings;
    const avgRating =
      scores.length > 0
        ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 10) / 10
        : null;
    const noShows = w.applications.filter((a) => a.outcome === "NO_SHOW").length;

    const matchingAgencyRep = w.representations.find((r) => agencyIdsSet.has(r.agencyId));
    const isIndependentSelfRegistered =
      w.representations.length === 0 && Boolean(p?.isLookingForWork) && Boolean(w.consentedAt);

    if (!matchingAgencyRep && !isIndependentSelfRegistered) continue;

    // Если у кандидата есть город и он явно другой, и нет координат — отсекаем только для свободных
    const wCityKey = p?.cityKey ?? cityKeyOf(p?.city);
    if (
      isIndependentSelfRegistered &&
      shiftCityKey &&
      wCityKey &&
      wCityKey !== shiftCityKey &&
      (p?.homeLat === null || p?.homeLat === undefined)
    ) {
      continue;
    }

    const positionIds = (p?.skills ?? []).map((s) => s.positionId);
    const positionNames = (p?.skills ?? []).map((s) => s.position.name);

    const scored = scoreCandidateForShift(target, {
      city: p?.city ?? null,
      cityKey: wCityKey,
      homeAddress: p?.homeAddress ?? null,
      homeLat: p?.homeLat ?? null,
      homeLng: p?.homeLng ?? null,
      metro: p?.metro ?? null,
      positionIds,
      hasMedBook:
        Boolean(p?.hasMedBook || p?.medBookNumber) &&
        !isMedBookExpired(p?.medBookExpiresAt ?? null, shift.shiftStart),
      npdStatus: p?.npdStatus ?? null,
      hasJump: Boolean(p?.jumpContractorId),
      sbStatus,
      isTop,
      avgRating,
      noShows,
    });

    const displayName = w.name || "Исполнитель";
    // 152-ФЗ: скрываем точный телефон и домашний адрес для всех не-откликнувшихся кандидатов
    // (агентство видит контакты только СВОИХ активных сотрудников; отель — только район/метро и маску).
    const exposeContacts = Boolean(params.agencyId && matchingAgencyRep);
    const phoneDigits = (w.phone ?? "").replace(/\D/g, "");
    const maskedPhone = phoneDigits.length >= 4 ? `+7 *** ***-**-${phoneDigits.slice(-2)}` : null;
    const publicArea = [p?.city, p?.metro ? `м. ${p.metro}` : null].filter(Boolean).join(", ");
    const item: RecommendedCandidate = {
      id: w.id,
      name: displayName,
      initials: initialsOf(displayName),
      phone: exposeContacts ? w.phone : maskedPhone,
      city: p?.city ?? null,
      homeAddress: exposeContacts ? (p?.homeAddress ?? null) : (publicArea || null),
      metro: p?.metro ?? null,
      positions: positionNames,
      hasMedBook: Boolean(p?.hasMedBook || p?.medBookNumber),
      hasInn: Boolean(p?.inn),
      npdStatus: p?.npdStatus ?? null,
      hasJump: Boolean(p?.jumpContractorId),
      sbStatus,
      isTop,
      avgRating,
      ratingsCount: scores.length,
      shiftsCount: w.applications.length,
      noShows,
      distanceKm: scored.distanceKm,
      distanceLabel: scored.distanceLabel,
      matchScore: scored.score,
      reasons: scored.reasons,
      source: matchingAgencyRep ? "AGENCY" : "SELF_REGISTERED",
      agencyName: matchingAgencyRep?.agency.name ?? null,
      alreadyApplied: appliedIds.has(w.id),
    };

    if (matchingAgencyRep) {
      agencyCandidates.push(item);
    } else if (isIndependentSelfRegistered) {
      selfRegisteredCandidates.push(item);
    }
  }

  const sortFn = (a: RecommendedCandidate, b: RecommendedCandidate) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return (b.avgRating ?? 0) - (a.avgRating ?? 0);
  };

  return {
    agencyCandidates: agencyCandidates.sort(sortFn).slice(0, limit),
    selfRegisteredCandidates: selfRegisteredCandidates.sort(sortFn).slice(0, limit),
  };
}
