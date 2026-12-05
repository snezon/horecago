import { prisma } from "@/lib/db";
import { notify } from "@/lib/domain/notify";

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
    include: { shift: true, worker: true },
  });
  if (!application) return "NOT_FOUND";
  let isEmployer = application.shift.hrId === hrUserId;
  if (!isEmployer && application.shift.orgId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: hrUserId, orgId: application.shift.orgId } },
      select: { role: true },
    });
    isEmployer = Boolean(member);
  }
  if (!isEmployer) return "NOT_OWNER";
  if (application.status !== "HIRED") return "NOT_HIRED";
  if (application.shift.shiftEnd.getTime() > now.getTime()) return "TOO_EARLY";

  const reviews = await prisma.review.count({
    where: { shiftId: application.shiftId },
  });
  if (reviews > 0 && application.outcome !== outcome) return "FROZEN";

  await prisma.application.update({
    where: { id: applicationId },
    data: { outcome, outcomeAt: now },
  });

  // Зовём оценить только когда человек вышел: после невыхода оценивать нечего,
  // невыход уже зафиксирован фактом и сам опускает рейтинг.
  if (outcome === "SHOWED") {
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
