import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/app-url";
import { shiftLabel, formatRub } from "@/lib/datetime";

/**
 * Письмо заказчику о новом отклике. До этого единственным, кто узнавал о
 * событии по почте, был работник: заказчик видел отклик, только если сам
 * заходил на сайт, — а смены закрываются за часы.
 *
 * Ошибка отправки отклик не отменяет: почта чинится, отклик нет.
 */
export async function notifyNewApplication(
  applicationId: string,
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: { include: { position: true, hr: true } },
      worker: true,
    },
  });
  if (!application) return false;

  const { shift, worker } = application;
  const who = worker.name?.trim() || worker.email;
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);
  const link = appUrl(`/hr/shifts/${shift.id}`).toString();

  // Авто-найм мог занять место тем же действием, которым создан отклик.
  // Звать заказчика «посмотреть отклик» в этом случае — вводить в заблуждение.
  const hired = application.status === "HIRED";
  const lead = hired
    ? `<p><b>${who}</b> откликнулся на смену «${shift.title}» и нанят автоматически по вашим условиям.</p>`
    : `<p>Новый отклик на смену «${shift.title}»: <b>${who}</b>.</p>`;

  const html = `
    <p>Здравствуйте!</p>
    ${lead}
    <p>Кто нужен: ${shift.position.name}<br>Когда: ${when}<br>Где: ${shift.address}<br>Оплата: ${formatRub(shift.payment)} ₽ за смену</p>
    <p><a href="${link}">Открыть смену</a></p>
  `;
  const text = hired
    ? `${who} откликнулся на смену «${shift.title}» и нанят автоматически. ${when}. ${link}`
    : `Новый отклик на смену «${shift.title}»: ${who}. ${when}. ${link}`;

  const subject = hired
    ? `Нанят автоматически: ${shift.title}`
    : `Новый отклик: ${shift.title}`;

  const delivery = await sendEmail(shift.hr.email, subject, html, text);
  return delivery.ok;
}
