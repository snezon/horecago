import { prisma } from "@/lib/db";
import { shiftLabel, formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { netRateForProvider } from "@/lib/domain/finance";

/**
 * Уведомление при подтверждении выхода (HIRED):
 * 1) Кандидату — что он принят на смену (дата, адрес, оплата).
 * 2) HR-агентству (если кандидат подан от агентства) — что их кандидат принят отелем.
 * При отказе (REJECTED) уведомления намеренно НЕ отправляются.
 */
export async function notifyHired(applicationId: string): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: {
        include: {
          position: true,
          org: { select: { name: true, contactName: true, contactPhone: true, contactEmail: true } },
          hr: { include: { hrProfile: { select: { hotelName: true } } } },
        },
      },
      worker: true,
    },
  });
  if (!application || application.status !== "HIRED") return false;

  const { shift, worker } = application;
  const hotelName = shift.org?.name || shift.hr.hrProfile?.hotelName || "Отель";
  const workerName = worker.name?.trim() || worker.email;
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);

  const contactParts = [
    shift.org?.contactName?.trim(),
    shift.org?.contactPhone?.trim(),
    shift.org?.contactEmail?.trim(),
  ].filter(Boolean);
  const contactLine = contactParts.length
    ? `Контакты для связи: ${contactParts.join(" · ")}`
    : "Если планы изменились — предупредите работодателя заранее, контакты есть на странице смены.";

  const workerResult = await notify(application.workerId, {
    kind: "HIRED",
    title: `✅ Вас приняли на смену: ${shift.title}`,
    body: [
      `Отель «${hotelName}» подтвердил ваш выход на смену «${shift.title}» (${shift.position.name}).`,
      `Когда: ${when}`,
      `Где: ${shift.address}`,
      `Оплата: ${formatRub(netRateForProvider(shift.payment))} ₽ за смену`,
      contactLine,
    ].join("\n"),
    url: `/shift/${shift.id}`,
    buttonText: "Открыть смену",
  });

  // Если кандидат подан от HR-агентства — уведомляем команду агентства о подтверждении
  if (application.agencyId) {
    const agencyMembers = await prisma.membership.findMany({
      where: { orgId: application.agencyId },
      select: { userId: true },
    });
    const rateLine = application.quotedHourlyRate
      ? `Согласованная ставка (к получению): ${formatRub(netRateForProvider(application.quotedHourlyRate))} ₽/ч`
      : `Оплата смены (к получению): ${formatRub(netRateForProvider(shift.payment))} ₽`;

    await Promise.all(
      agencyMembers.map((m) =>
        notify(m.userId, {
          kind: "HIRED",
          title: `✅ Кандидат принят: ${workerName}`,
          body: [
            `Отель «${hotelName}» принял вашего кандидата ${workerName} на смену «${shift.title}» (${shift.position.name}).`,
            `Когда: ${when}`,
            `Адрес: ${shift.address}`,
            rateLine,
          ].join("\n"),
          url: "/agency/shifts",
          buttonText: "Открыть смены агентства",
        }),
      ),
    );
  }

  return workerResult.saved;
}

/**
 * Найм сняли. Уведомляем кандидата и (если кандидат был от агентства) агентство,
 * чтобы можно было оперативно скорректировать расписание или предложить замену.
 */
export async function notifyHireReleased(
  applicationId: string,
): Promise<boolean> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      shift: { include: { org: { select: { name: true } } } },
      worker: true,
    },
  });
  if (!application) return false;

  const { shift, worker } = application;
  const hotelName = shift.org?.name || "Отель";
  const workerName = worker.name?.trim() || worker.email;
  const when = shiftLabel(shift.shiftStart, shift.shiftEnd);

  const result = await notify(application.workerId, {
    kind: "HIRE_RELEASED",
    title: `Найм снят: ${shift.title}`,
    body: [
      `Работодатель (${hotelName}) снял найм на смену «${shift.title}».`,
      `Когда была: ${when}`,
      "Смена снова открыта — можно откликнуться на другую смену.",
    ].join("\n"),
    url: `/shift/${shift.id}`,
    buttonText: "Открыть смену",
  });

  if (application.agencyId) {
    const agencyMembers = await prisma.membership.findMany({
      where: { orgId: application.agencyId },
      select: { userId: true },
    });
    await Promise.all(
      agencyMembers.map((m) =>
        notify(m.userId, {
          kind: "HIRE_RELEASED",
          title: `Снят кандидат: ${workerName}`,
          body: [
            `Отель «${hotelName}» снял кандидата ${workerName} со смены «${shift.title}».`,
            `Когда: ${when}`,
            "Вы можете предложить замену на странице смен.",
          ].join("\n"),
          url: "/agency/shifts",
          buttonText: "Подобрать замену",
        }),
      ),
    );
  }

  return result.saved;
}
