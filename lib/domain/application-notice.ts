import { prisma } from "@/lib/db";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { parsePermissions } from "@/lib/domain/permissions";

/**
 * Уведомление HR/владельцу отеля о новом отклике соискателя или подаче кандидата
 * от HR-агентства. Включает точное число кандидатов, ожидающих ответа по этой смене.
 *
 * Сбой доставки отклик не отменяет: каналы чинятся, отклик нет.
 */
export async function notifyNewApplication(
  applicationId: string,
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      agency: { select: { name: true } },
      shift: {
        include: {
          position: true,
          org: { select: { id: true, name: true } },
        },
      },
      worker: true,
    },
  });
  if (!application) return false;

  const { shift, worker, agency } = application;
  const who = worker.name?.trim() || worker.email;
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);
  const hired = application.status === "HIRED";

  // Сколько кандидатов сейчас ожидают ответа по этой смене
  const pendingCount = await prisma.application.count({
    where: {
      shiftId: shift.id,
      status: "PENDING",
      initiator: { in: ["WORKER", "AGENCY"] },
    },
  });

  // Кому слать: всем участникам отеля с правом AGENCIES (HR/Owner); если orgId нет — автору смены
  const recipientIds = new Set<string>();
  if (shift.orgId) {
    const members = await prisma.membership.findMany({
      where: { orgId: shift.orgId },
      select: { userId: true, role: true, permissions: true },
    });
    for (const m of members) {
      if (m.role === "OWNER" || m.role === "ADMIN" || parsePermissions(m.permissions).includes("AGENCIES")) {
        recipientIds.add(m.userId);
      }
    }
  }
  if (recipientIds.size === 0) {
    recipientIds.add(shift.hrId);
  }

  const title = hired
    ? `Нанят автоматически: ${shift.title}`
    : agency
      ? `Новый кандидат от «${agency.name}»: ${shift.title}`
      : `Новый отклик: ${shift.title}`;

  const rateLine = application.quotedHourlyRate
    ? `Предложенная ставка: ${formatRub(application.quotedHourlyRate)} ₽/ч`
    : `Оплата: ${formatRub(shift.payment)} ₽ за смену`;

  const bodyLines = [
    hired
      ? `${who} откликнулся и нанят автоматически по вашим условиям.`
      : agency
        ? `HR-агентство «${agency.name}» подало кандидата: ${who}.`
        : `${who} откликнулся на смену «${shift.title}».`,
    `Должность: ${shift.position.name}`,
    `Когда: ${when}`,
    `Где: ${shift.address}`,
    rateLine,
    `Ожидают ответа: ${pendingCount} · Подтверждено: ${shift.hiredCount} из ${shift.headcount}`,
  ];

  let anySaved = false;
  await Promise.all(
    Array.from(recipientIds).map(async (uid) => {
      const res = await notify(uid, {
        kind: "NEW_APPLICATION",
        title,
        body: bodyLines.join("\n"),
        url: `/hr/shifts/${shift.id}`,
        buttonText: "Посмотреть кандидатов",
      });
      if (res.saved) anySaved = true;
    }),
  );

  return anySaved;
}
