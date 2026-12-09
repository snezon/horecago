import { prisma } from "@/lib/db";
import { notify } from "@/lib/domain/notify";
import { hasPermission } from "@/lib/domain/permissions";
import { plannedHoursOf } from "@/lib/domain/vms";

export type Outcome = "SHOWED" | "NO_SHOW";

export type OutcomeResult =
  | "OK"
  | "NOT_FOUND"
  | "NOT_OWNER"
  | "NOT_HIRED"
  | "TOO_EARLY"
  | "FROZEN";

/**
 * Отметка исхода смены — то самое «завершить сотрудничество». Она же открывает
 * отзывы обеим сторонам.
 *
 * Отметить можно только после окончания смены: иначе исход проставляли бы
 * заранее, и он перестал бы что-либо значить. Поправить ошибочную отметку
 * можно, пока никто не написал отзыв, — дальше исход заморожен, потому что на
 * нём уже основаны чужие слова.
 */
export async function markOutcome(
  applicationId: string,
  hrUserId: string,
  outcome: Outcome,
  now: Date = new Date(),
): Promise<OutcomeResult> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: { include: { department: { select: { name: true } } } },
      worker: true,
    },
  });
  if (!application) return "NOT_FOUND";

  let isEmployer = false;
  if (application.shift.orgId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: hrUserId, orgId: application.shift.orgId } },
      include: { org: { select: { type: true } } },
    });
    if (member && member.org.type === "CLIENT") {
      const canMark =
        member.role === "OWNER" ||
        member.role === "ADMIN" ||
        member.role === "SUPERVISOR" ||
        hasPermission(member, "CHECKIN") ||
        hasPermission(member, "AGENCIES");
      const scopedDept =
        member.role === "SUPERVISOR" && !hasPermission(member, "AGENCIES")
          ? member.department?.trim().toLowerCase()
          : null;
      const deptOk =
        !scopedDept ||
        (application.shift.department?.name ?? "").trim().toLowerCase() === scopedDept;
      isEmployer = canMark && deptOk;
    }
  } else {
    isEmployer = application.shift.hrId === hrUserId;
  }
  if (!isEmployer) return "NOT_OWNER";
  if (application.status !== "HIRED") return "NOT_HIRED";
  if (application.payoutStatus === "PAID" || application.payoutStatus === "PROCESSING") {
    return "FROZEN";
  }
  if (application.shift.shiftEnd.getTime() > now.getTime()) return "TOO_EARLY";

  const plannedMinutes = Math.round(plannedHoursOf(application.shift) * 60);
  const outcomeChanged = application.outcome !== outcome;

  // Атомарно проверяем отзывы и статус выплаты внутри транзакции (защита от TOCTOU)
  const txRes = await prisma.$transaction(async (tx): Promise<OutcomeResult> => {
    const reviews = await tx.review.count({
      where: {
        shiftId: application.shiftId,
        OR: [
          { authorRole: "WORKER", authorId: application.workerId },
          { authorRole: "HR", subjectId: application.workerId },
        ],
      },
    });
    if (reviews > 0 && application.outcome !== outcome) return "FROZEN";

    const updated = await tx.application.updateMany({
      where: {
        id: applicationId,
        status: "HIRED",
        payoutStatus: { notIn: ["PAID", "PROCESSING"] },
      },
      data:
        outcome === "SHOWED"
          ? {
              outcome,
              outcomeAt: now,
              actualMinutes:
                application.actualMinutes && application.actualMinutes > 0
                  ? application.actualMinutes
                  : plannedMinutes,
              supervisorConfirmedAt: application.supervisorConfirmedAt ?? now,
              ...(application.payoutChannel === "JUMP_DIRECT" &&
              application.payoutStatus === "PENDING"
                ? { payoutStatus: "READY" }
                : {}),
            }
          : {
              outcome,
              outcomeAt: now,
              actualMinutes: 0,
              supervisorConfirmedAt: now,
              ...(application.payoutStatus === "READY" ? { payoutStatus: "PENDING" } : {}),
            },
    });
    if (updated.count === 0) return "FROZEN";
    return "OK";
  });

  if (txRes !== "OK") return txRes;

  // Зовём оценить только при первичном выставлении SHOWED (с dedupeKey от дублей)
  if (outcome === "SHOWED" && outcomeChanged) {
    await notify(application.workerId, {
      kind: "REVIEW_REQUESTED",
      title: `Оцените смену: ${application.shift.title}`,
      body: "Смена закончилась. Поставьте оценку работодателю — она появится, когда оценят обе стороны.",
      url: `/shift/${application.shiftId}`,
      dedupeKey: `REVIEW_REQUESTED:${application.workerId}:${application.shiftId}:${application.workerId}`,
    });
    await notify(hrUserId, {
      kind: "REVIEW_REQUESTED",
      title: `Оцените работника: ${application.shift.title}`,
      body: "Смена закончилась. Поставьте оценку — она появится, когда оценят обе стороны.",
      url: `/hr/shifts/${application.shiftId}`,
      dedupeKey: `REVIEW_REQUESTED:${hrUserId}:${application.shiftId}:${application.workerId}`,
    });
  }

  return "OK";
}
