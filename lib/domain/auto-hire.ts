import { prisma } from "@/lib/db";
import { hireApplication } from "@/lib/domain/hiring";
import { matchShift, type MatchResult } from "@/lib/domain/matching";
import { notifyHired } from "@/lib/domain/hire-notice";
import { notify } from "@/lib/domain/notify";
import { busyWorkerIds } from "@/lib/domain/availability";
import { effectiveHourlyRate } from "@/lib/domain/vms";

/**
 * За сколько до начала смены автоматика обязана принять решение. Решать за
 * полчаса бессмысленно: человеку надо успеть доехать, а заказчику — найти
 * замену, если никто не подошёл.
 */
export const DECIDE_BEFORE_SHIFT_MS = 2 * 60 * 60 * 1000;

/** Окна сбора откликов, из которых выбирает заказчик. */
export const AUTO_HIRE_WINDOWS = [60, 180, 720];
export const DEFAULT_AUTO_HIRE_WINDOW_MIN = 180;

/**
 * Когда автоматика решает по смене: публикация плюс окно, но не позже чем за
 * два часа до начала. Если смена начинается совсем скоро, решение принимается
 * сразу — лучше нанять первого подходящего, чем не нанять никого.
 */
export function computeDecideAt(
  publishedAt: Date,
  windowMin: number,
  shiftStart: Date,
): Date {
  const byWindow = publishedAt.getTime() + windowMin * 60_000;
  const latest = shiftStart.getTime() - DECIDE_BEFORE_SHIFT_MS;
  return new Date(Math.max(publishedAt.getTime(), Math.min(byWindow, latest)));
}

export interface Candidate {
  applicationId: string;
  createdAt: Date;
  match: MatchResult;
}

/**
 * Порядок отбора: больше совпавших условий — выше; при равенстве выигрывает
 * тот, кто откликнулся раньше. Это работник может проверить сам, в отличие
 * от любой непрозрачной оценки.
 */
export function rankCandidates(candidates: Candidate[]): Candidate[] {
  return [...candidates]
    .filter((c) => c.match.fits)
    .sort((a, b) => {
      const byMatched = b.match.matched.length - a.match.matched.length;
      if (byMatched !== 0) return byMatched;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });
}

const SHIFT_WITH_APPLICATIONS = {
  applications: {
    // Никогда не автонанимаем односторонние приглашения HR, на которые работник не отвечал
    where: { status: "PENDING", initiator: { not: "HR" } },
    include: {
      worker: { include: { workerProfile: true } },
    },
  },
} as const;

type ShiftRow = Awaited<
  ReturnType<
    typeof prisma.shift.findFirst<{ include: typeof SHIFT_WITH_APPLICATIONS }>
  >
>;

function maxAgencyRateForShift(shift: {
  hourlyRate: number | null;
  payment: number;
  kind: string;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
}): number {
  return effectiveHourlyRate({ quotedHourlyRate: null }, shift);
}

function candidatesOf(
  shift: NonNullable<ShiftRow>,
  busy: Set<string>,
): Candidate[] {
  const maxRate = maxAgencyRateForShift(shift);
  return shift.applications
    .filter((a) => a.worker.workerProfile)
    // Защита от завышенной агентской ставки при автонайме (даже если задан только shift.payment)
    .filter(
      (a) =>
        !(
          a.initiator === "AGENCY" &&
          maxRate > 0 &&
          a.quotedHourlyRate &&
          a.quotedHourlyRate > maxRate
        ),
    )
    // Занятого на пересекающейся смене нанимать нельзя: он туда просто не
    // придёт, а заказчик узнает об этом утром в день смены.
    .filter((a) => !busy.has(a.workerId))
    .map((a) => ({
      applicationId: a.id,
      createdAt: a.createdAt,
      match: matchShift(shift, {
        city: a.worker.workerProfile!.city,
        metro: a.worker.workerProfile!.metro,
        hasMedBook: a.worker.workerProfile!.hasMedBook,
        medBookExpiresAt: a.worker.workerProfile!.medBookExpiresAt,
        isRussianCitizen: a.worker.workerProfile!.isRussianCitizen,
        hasWorkPermit: a.worker.workerProfile!.hasWorkPermit,
        minPayment: a.worker.workerProfile!.minPayment,
      }),
    }));
}

/**
 * Прогон по сменам, у которых подошёл срок решения. Найм делает
 * `hireApplication` — он же занимает место условным обновлением, поэтому
 * параллельный ручной найм автоматике не мешает: лишний кандидат просто
 * получит отказ в месте, а не отберёт чужое.
 */
export async function runAutoHire(now: Date = new Date()): Promise<{
  shifts: number;
  hired: string[];
}> {
  const due = await prisma.shift.findMany({
    where: {
      autoHire: true,
      autoHireDoneAt: null,
      status: "OPEN",
      shiftStart: { gt: now },
      autoHireDecideAt: { lte: now },
    },
    include: SHIFT_WITH_APPLICATIONS,
    orderBy: { autoHireDecideAt: "asc" },
    take: 100,
  });

  const hired: string[] = [];
  for (const shift of due) {
    try {
      const seats = Math.max(0, shift.headcount - shift.hiredCount);
      const busy = await busyWorkerIds(shift.shiftStart, shift.shiftEnd, shift.id);
      let hiredHere = 0;
      let hitNoSeats = false;
      const appById = new Map(shift.applications.map((a) => [a.id, a]));
      for (const candidate of rankCandidates(candidatesOf(shift, busy))) {
        if (hiredHere >= seats) break;
        const appRow = appById.get(candidate.applicationId);
        const result = await hireApplication(candidate.applicationId, undefined, undefined, {
          now,
          disallowInitiator: "HR",
          // FIN-1: атомарная проверка ставки внутри транзакции авто-найма (защита от подмены на лету)
          expectedQuotedHourlyRate: appRow?.quotedHourlyRate ?? null,
        });
        if (result === "HIRED") {
          hired.push(candidate.applicationId);
          hiredHere += 1;
          await notifyHired(candidate.applicationId).catch((err) =>
            console.error("[cron:auto-hire] notifyHired failed", err),
          );
        }
        if (result === "NO_SEATS") {
          hitNoSeats = true;
          break;
        }
      }

      // Сначала фиксируем autoHireDoneAt, чтобы повторный прогон не продублировал уведомление
      await prisma.shift.update({
        where: { id: shift.id },
        data: { autoHireDoneAt: now },
      });

      const filledAll = hitNoSeats || hiredHere >= seats;
      await notify(shift.hrId, {
        kind: "AUTO_HIRE_DONE",
        title: `Авто-найм: ${shift.title}`,
        body:
          hiredHere > 0
            ? filledAll
              ? `Занято мест: ${hiredHere}. Смена полностью укомплектована.`
              : `Занято мест: ${hiredHere}. Смена перешла в добор: подходящие отклики занимают оставшиеся места сразу.`
            : "Подходящих откликов не нашлось. Смена перешла в добор — можно нанять вручную или дождаться новых.",
        url: `/hr/shifts/${shift.id}`,
        dedupeKey: `AUTO_HIRE_DONE:${shift.id}`,
      });
    } catch (err) {
      console.error("[cron:auto-hire] shift failed", {
        shiftId: shift.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { shifts: due.length, hired };
}

/**
 * Добор после окна: смена с авто-наймом, у которой решение уже принято, не
 * должна ждать человека — подходящий отклик занимает свободное место сразу.
 */
export async function autoHireOnApplication(
  applicationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: true,
      worker: { include: { workerProfile: true } },
    },
  });
  if (!application?.worker.workerProfile) return false;
  if (application.initiator === "HR") return false;

  const shift = application.shift;
  if (!shift.autoHire || !shift.autoHireDoneAt) return false;
  if (shift.status !== "OPEN" || shift.hiredCount >= shift.headcount) return false;
  if (shift.shiftStart.getTime() <= now.getTime()) return false;
  const maxRate = maxAgencyRateForShift(shift);
  if (
    application.initiator === "AGENCY" &&
    maxRate > 0 &&
    application.quotedHourlyRate &&
    application.quotedHourlyRate > maxRate
  ) {
    return false;
  }

  const profile = application.worker.workerProfile;
  const match = matchShift(shift, {
    city: profile.city,
    metro: profile.metro,
    hasMedBook: profile.hasMedBook,
    medBookExpiresAt: profile.medBookExpiresAt,
    isRussianCitizen: profile.isRussianCitizen,
    hasWorkPermit: profile.hasWorkPermit,
    minPayment: profile.minPayment,
  });
  if (!match.fits) return false;

  const busy = await busyWorkerIds(shift.shiftStart, shift.shiftEnd, shift.id);
  if (busy.has(application.workerId)) return false;

  const hired =
    (await hireApplication(applicationId, undefined, undefined, {
      now,
      disallowInitiator: "HR",
      expectedQuotedHourlyRate: application.quotedHourlyRate ?? null,
    })) === "HIRED";
  if (hired) await notifyHired(applicationId);
  return hired;
}
