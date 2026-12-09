import { prisma } from "@/lib/db";
import { notify } from "@/lib/domain/notify";
import { hasPermission } from "@/lib/domain/permissions";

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
  if (application.payoutStatus === "PAID") return "FROZEN";
  if (application.shift.shiftEnd.getTime() > now.getTime()) return "TOO_EARLY";

  // Проверяем отзывы только по конкретному работнику (чтобы на многоместной смене
  // отзыв по 1-му сотруднику не замораживал отметки для остальных).
  const reviews = await prisma.review.count({
    where: {
      shiftId: application.shiftId,
      OR: [
        { authorRole: "WORKER", authorId: application.workerId },
        { authorRole: "HR", subjectId: application.workerId },
      ],
    },
  });
  if (reviews > 0 && application.outcome !== outcome) return "FROZEN";

  const outcomeChanged = application.outcome !== outcome;
  await prisma.application.update({
    where: { id: applicationId },
    data: { outcome, outcomeAt: now },
  });

  // Зовём оценить только при первичном выставлении SHOWED
  if (outcome === "SHOWED" && outcomeChanged) {
    await notify(application.workerId, {
      kind: "REVIEW_REQUESTED",
      title: `Оцените смену: ${application.shift.title}`,
      body: "Смена закончилась. Поставьте оценку работодателю — она появится, когда оценят обе стороны.",
      url: `/shift/${application.shiftId}`,
    });
    await notify(hrUserId, {
      kind: "REVIEW_REQUESTED",
      title: `Оцените работника: ${application.shift.title}`,
      body: "Смена закончилась. Поставьте оценку — она появится, когда оценят обе стороны.",
      url: `/hr/shifts/${application.shiftId}`,
    });
  }

  return "OK";
}
