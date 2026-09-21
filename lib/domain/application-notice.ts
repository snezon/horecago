import { prisma } from "@/lib/db";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";

/**
 * Уведомление заказчику о новом отклике. До этого единственным, кто узнавал о
 * событии, был работник: заказчик видел отклик, только если сам заходил на
 * сайт, — а смены закрываются за часы.
 *
 * Сбой доставки отклик не отменяет: каналы чинятся, отклик нет.
 */
export async function notifyNewApplication(
  applicationId: string,
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { shift: { include: { position: true } }, worker: true },
  });
  if (!application) return false;

  const { shift, worker } = application;
  const who = worker.name?.trim() || worker.email;
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);

  // Авто-найм мог занять место тем же действием, которым создан отклик.
  // Звать заказчика «посмотреть отклик» в этом случае — вводить в заблуждение.
  const hired = application.status === "HIRED";

  const result = await notify(shift.hrId, {
    kind: "NEW_APPLICATION",
    title: hired
      ? `Нанят автоматически: ${shift.title}`
      : `Новый отклик: ${shift.title}`,
    body: [
      hired
        ? `${who} откликнулся и нанят автоматически по вашим условиям.`
        : `${who} откликнулся на смену «${shift.title}».`,
      `Кто нужен: ${shift.position.name}`,
      `Когда: ${when}`,
      `Где: ${shift.address}`,
      `Оплата: ${formatRub(shift.payment)} ₽ за смену`,
    ].join("\n"),
    url: `/hr/shifts/${shift.id}`,
  });

  return result.saved;
}
