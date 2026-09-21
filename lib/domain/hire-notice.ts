import { prisma } from "@/lib/db";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";

/**
 * Уведомление нанятому. Особенно важно при авто-найме: человека взяли на смену
 * без чьего-либо клика, и узнать об этом, случайно зайдя на сайт, он не должен.
 * Сбой доставки найм не отменяет — каналы чинятся, смена нет.
 */
export async function notifyHired(applicationId: string): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { shift: { include: { position: true } }, worker: true },
  });
  if (!application || application.status !== "HIRED") return false;

  const { shift } = application;
  const result = await notify(application.workerId, {
    kind: "HIRED",
    title: `Вас взяли на смену: ${shift.title}`,
    body: [
      `Вас взяли на смену «${shift.title}» (${shift.position.name}).`,
      `Когда: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}`,
      `Где: ${shift.address}`,
      `Оплата: ${formatRub(shift.payment)} ₽ за смену`,
      "Если планы изменились — предупредите работодателя заранее, его контакты есть на странице смены.",
    ].join("\n"),
    url: `/shift/${shift.id}`,
  });

  return result.saved;
}

/**
 * Найм сняли. Человек уже рассчитывал на эту смену, узнать об отмене по факту
 * неявки он не должен.
 */
export async function notifyHireReleased(
  applicationId: string,
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { shift: true },
  });
  if (!application) return false;

  const { shift } = application;
  const result = await notify(application.workerId, {
    kind: "HIRE_RELEASED",
    title: `Найм снят: ${shift.title}`,
    body: [
      `Работодатель снял найм на смену «${shift.title}».`,
      `Когда была: ${shiftLabel(shift.shiftStart, shift.shiftEnd)}`,
      "Смена снова открыта — можно откликнуться заново или выбрать другую.",
    ].join("\n"),
    url: `/shift/${shift.id}`,
  });

  return result.saved;
}
