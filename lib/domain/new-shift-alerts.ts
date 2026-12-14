import { prisma } from "@/lib/db";
import { formatRub, shiftLabel } from "@/lib/datetime";
import { busyWorkerIds } from "@/lib/domain/availability";
import { isShiftExpired } from "@/lib/domain/feed-days";
import { netRateForProvider } from "@/lib/domain/finance-shared";
import { checkGradeEligibility, gradeMeta } from "@/lib/domain/grades";
import { isMedBookExpired } from "@/lib/domain/med-book";
import { notify } from "@/lib/domain/notify";
import { plannedHoursOf } from "@/lib/domain/vms";
import { isSyntheticEmail } from "@/lib/format";

/** Максимум адресатов за одну публикацию смены (защита SMTP/Telegram от перегрузки). */
export const MAX_NEW_SHIFT_ALERTS_PER_SHIFT = 200;

/** Анти-спам: не более N уведомлений о новых сменах одному кандидату за 24 часа. */
export const MAX_NEW_SHIFT_ALERTS_PER_WORKER_24H = 5;

const SEND_BATCH_SIZE = 10;

export interface NewShiftNotifyResult {
  matched: number;
  sent: number;
  emailed: number;
  telegram: number;
  max: number;
  directCandidatesNotified: number;
  agencyCandidatesNotified: number;
}

export interface NotifyNewShiftOptions {
  now?: Date;
  maxRecipients?: number;
  maxPerWorker24h?: number;
}

function buildPerksLine(shift: {
  providesMeal: boolean;
  providesLodging: boolean;
  paysTravel: boolean;
  requireMedBook: boolean;
}): string | null {
  const parts: string[] = [];
  if (shift.providesMeal) parts.push("питание");
  if (shift.providesLodging) parts.push("проживание");
  if (shift.paysTravel) parts.push("оплата проезда");
  if (shift.requireMedBook) parts.push("нужна ЛМК");
  return parts.length > 0 ? `Условия: ${parts.join(" · ")}` : null;
}

/**
 * Рассылает уведомления на Email, в Telegram (+ MAX и кабинет) подходящим
 * прямым кандидатам и кандидатам HR-агентств о новой опубликованной смене.
 *
 * Правила фильтрации и защиты от спама:
 * - только OPEN, не просроченные смены со свободными местами;
 * - для AGENCIES_ONLY уведомляются только кандидаты с активным представительством HR-агентства;
 * - для PUBLIC уведомляются и прямые кандидаты, и кандидаты агентств;
 * - исключаются занятые на пересекающихся HIRED-сменах, заблокированные СБ / ЧС отеля,
 *   сотрудники самого отеля и уже откликнувшиеся;
 * - учитываются город, специальность (если заполнены), грейд, медкнижка, разрешение на работу,
 *   минимальная ставка и тумблеры isLookingForWork / notifyNewShifts;
 * - идемпотентность по dedupeKey `NEW_SHIFT_VACANCY:<workerId>:<shiftId>` и лимит 5/сутки на кандидата.
 */
export async function notifyCandidatesAboutNewShift(
  shiftId: string,
  opts: NotifyNewShiftOptions = {},
): Promise<NewShiftNotifyResult> {
  const empty: NewShiftNotifyResult = {
    matched: 0,
    sent: 0,
    emailed: 0,
    telegram: 0,
    max: 0,
    directCandidatesNotified: 0,
    agencyCandidatesNotified: 0,
  };

  const now = opts.now ?? new Date();
  const maxRecipients = opts.maxRecipients ?? MAX_NEW_SHIFT_ALERTS_PER_SHIFT;
  const maxPerWorker24h = opts.maxPerWorker24h ?? MAX_NEW_SHIFT_ALERTS_PER_WORKER_24H;

  const shift = await prisma.shift.findUnique({
    where: { id: shiftId },
    include: {
      position: { select: { id: true, name: true } },
      org: { select: { id: true, name: true } },
      hr: { include: { hrProfile: { select: { hotelName: true } } } },
    },
  });

  if (!shift || shift.status !== "OPEN") return empty;
  if (isShiftExpired(shift, now)) return empty;
  const freeSeats = Math.max(0, shift.headcount - shift.hiredCount);
  if (freeSeats === 0) return empty;

  const dayAgo = new Date(now.getTime() - 24 * 3_600_000);

  const [
    busySet,
    existingApps,
    ownMembers,
    clearances,
    recentVacancyAlerts,
    candidates,
  ] = await Promise.all([
    busyWorkerIds(shift.shiftStart, shift.shiftEnd, shift.id),
    prisma.application.findMany({
      where: { shiftId: shift.id },
      select: { workerId: true },
    }),
    shift.orgId
      ? prisma.membership.findMany({
          where: { orgId: shift.orgId },
          select: { userId: true },
        })
      : Promise.resolve([]),
    shift.orgId
      ? prisma.workerOrgClearance.findMany({
          where: { orgId: shift.orgId },
          select: { workerId: true, sbStatus: true, listStatus: true },
        })
      : Promise.resolve([]),
    prisma.notification.groupBy({
      by: ["userId"],
      where: {
        kind: "NEW_SHIFT_VACANCY",
        createdAt: { gte: dayAgo },
      },
      _count: { _all: true },
    }),
    prisma.user.findMany({
      where: {
        role: "WORKER",
        workerProfile: {
          is: {
            isLookingForWork: true,
            notifyNewShifts: true,
          },
        },
        ...(shift.visibility === "AGENCIES_ONLY"
          ? { representations: { some: { status: "ACTIVE" } } }
          : {}),
      },
      select: {
        id: true,
        email: true,
        telegramId: true,
        maxUserId: true,
        workerProfile: {
          select: {
            cityKey: true,
            hasMedBook: true,
            medBookExpiresAt: true,
            isRussianCitizen: true,
            hasWorkPermit: true,
            minPayment: true,
            skills: { select: { positionId: true, grade: true } },
          },
        },
        representations: {
          where: { status: "ACTIVE" },
          select: {
            agencyId: true,
            agency: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  const existingAppIds = new Set(existingApps.map((a) => a.workerId));
  const ownMemberIds = new Set(ownMembers.map((m) => m.userId));
  const clearanceByWorker = new Map(clearances.map((c) => [c.workerId, c]));
  const dailyCountByWorker = new Map(
    recentVacancyAlerts.map((r) => [r.userId, r._count._all]),
  );

  const netPay = netRateForProvider(shift.payment);
  const netHourly =
    shift.hourlyRate && shift.hourlyRate > 0 ? netRateForProvider(shift.hourlyRate) : null;
  const hours = plannedHoursOf(shift);

  const eligible: Array<{
    workerId: string;
    isAgencyWorker: boolean;
    agencyNames: string[];
    priority: number;
  }> = [];

  for (const w of candidates) {
    const profile = w.workerProfile;
    if (!profile) continue;

    // Не шлём автору смены, сотрудникам самого отеля, уже откликнувшимся и занятым в это время
    if (w.id === shift.hrId) continue;
    if (existingAppIds.has(w.id)) continue;
    if (ownMemberIds.has(w.id)) continue;
    if (busySet.has(w.id)) continue;

    // Анти-спам лимит за 24 часа
    if ((dailyCountByWorker.get(w.id) ?? 0) >= maxPerWorker24h) continue;

    // Не шлём заблокированным в этом отеле (СБ REJECTED / Чёрный список)
    const clearance = clearanceByWorker.get(w.id);
    if (clearance?.sbStatus === "REJECTED" || clearance?.listStatus === "BLACKLIST") {
      continue;
    }

    const isAgencyWorker = w.representations.length > 0;
    if (shift.visibility === "AGENCIES_ONLY" && !isAgencyWorker) continue;

    // Карточки-заглушки без реального email и без привязанных мессенджеров пропускаем
    const hasRealEmail = Boolean(w.email && !isSyntheticEmail(w.email));
    const hasMessenger = Boolean(w.telegramId || w.maxUserId);
    if (!hasRealEmail && !hasMessenger) continue;

    // Город: если указан и у смены, и у кандидата — должен совпадать
    if (shift.cityKey && profile.cityKey && profile.cityKey !== shift.cityKey) {
      continue;
    }

    // Медкнижка
    if (
      shift.requireMedBook &&
      (!profile.hasMedBook || isMedBookExpired(profile.medBookExpiresAt, shift.shiftStart))
    ) {
      continue;
    }

    // Разрешение на работу (отсекаем только если явно не гражданин РФ и нет разрешения)
    if (shift.requireWorkPermit && profile.isRussianCitizen === false && !profile.hasWorkPermit) {
      continue;
    }

    // Специальность и минимальный грейд
    const matchedSkill = profile.skills.find((s) => s.positionId === shift.positionId);
    if (shift.requiredGrade) {
      const gradeCheck = checkGradeEligibility(shift.requiredGrade, matchedSkill?.grade);
      if (!gradeCheck.allowed) continue;
    } else if (profile.skills.length > 0 && !matchedSkill) {
      continue;
    }

    // Желаемая минимальная ставка (для прямых кандидатов, с допуском -15%)
    if (
      !isAgencyWorker &&
      profile.minPayment &&
      profile.minPayment > 0 &&
      netPay > 0 &&
      netPay < Math.round(profile.minPayment * 0.85)
    ) {
      continue;
    }

    let priority = 0;
    if (clearance?.listStatus === "TOP") priority += 30;
    if (clearance?.sbStatus === "APPROVED") priority += 20;
    if (matchedSkill) priority += 15;
    if (shift.cityKey && profile.cityKey === shift.cityKey) priority += 10;
    if (hasMessenger) priority += 5;

    eligible.push({
      workerId: w.id,
      isAgencyWorker,
      agencyNames: w.representations.map((r) => r.agency.name),
      priority,
    });
  }

  if (eligible.length === 0) return empty;

  eligible.sort((a, b) => b.priority - a.priority);
  const targets = eligible.slice(0, maxRecipients);

  const hotelName = shift.org?.name || shift.hr.hrProfile?.hotelName || "Отель";
  const reqGrade = gradeMeta(shift.requiredGrade);
  const locationParts = [shift.city, shift.metro ? `м. ${shift.metro}` : null, shift.address]
    .map((p) => p?.trim())
    .filter(Boolean);
  const locationText = Array.from(new Set(locationParts)).join(", ");
  const perksLine = buildPerksLine(shift);
  const payText =
    netPay > 0
      ? netHourly
        ? `${formatRub(netPay)} ₽ (${formatRub(netHourly)} ₽/ч)`
        : `${formatRub(netPay)} ₽`
      : null;

  const titlePrefix = shift.isUrgent ? "🔥 Срочная смена" : "🔔 Новая смена";
  const title = payText
    ? `${titlePrefix}: ${shift.title} — ${formatRub(netPay)} ₽`
    : `${titlePrefix}: ${shift.title}`;

  const result: NewShiftNotifyResult = {
    matched: eligible.length,
    sent: 0,
    emailed: 0,
    telegram: 0,
    max: 0,
    directCandidatesNotified: 0,
    agencyCandidatesNotified: 0,
  };

  for (let i = 0; i < targets.length; i += SEND_BATCH_SIZE) {
    const batch = targets.slice(i, i + SEND_BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map(async (target) => {
        const lines: string[] = [
          `Отель «${hotelName}» опубликовал смену «${shift.title}» (${shift.position.name}${reqGrade ? ` · ${reqGrade.shortLabel}` : ""}).`,
          `Когда: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}${hours > 0 ? ` (${hours} ч)` : ""}`,
        ];
        if (locationText) lines.push(`Где: ${locationText}`);
        if (payText) {
          lines.push(
            shift.visibility === "AGENCIES_ONLY"
              ? `Ориентир оплаты: ${payText} (условия уточняйте в агентстве)`
              : `К получению на руки: ${payText}`,
          );
        }
        if (perksLine) lines.push(perksLine);

        if (shift.visibility === "AGENCIES_ONLY" && target.isAgencyWorker) {
          const agencyList = target.agencyNames.slice(0, 2).join(", ");
          lines.push(
            agencyList
              ? `Смена закрывается через HR-агентства — напишите координатору (${agencyList}), если готовы выйти.`
              : "Смена закрывается через HR-агентства — напишите своему координатору, если готовы выйти.",
          );
        } else {
          lines.push(`Свободных мест: ${freeSeats}. Откликнитесь, пока смена открыта.`);
        }

        const res = await notify(target.workerId, {
          kind: "NEW_SHIFT_VACANCY",
          title,
          body: lines.join("\n"),
          url: `/shift/${shift.id}`,
          buttonText: "Открыть смену",
          dedupeKey: `NEW_SHIFT_VACANCY:${target.workerId}:${shift.id}`,
        });

        return { target, res };
      }),
    );

    for (const item of settled) {
      if (item.status !== "fulfilled") continue;
      const { target, res } = item.value;
      if (res.saved) {
        result.sent += 1;
        if (res.emailed) result.emailed += 1;
        if (res.telegram) result.telegram += 1;
        if (res.max) result.max += 1;
        if (target.isAgencyWorker) {
          result.agencyCandidatesNotified += 1;
        } else {
          result.directCandidatesNotified += 1;
        }
      }
    }
  }

  return result;
}
