"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { autoHireOnApplication } from "@/lib/domain/auto-hire";
import { notifyNewApplication } from "@/lib/domain/application-notice";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";
import { ensurePendingClearance } from "@/lib/domain/clearances";
import { checkWorkerEligibility } from "@/lib/domain/vms";
import { logNonCriticalError } from "@/lib/guards";

export async function applyToShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");

  const shiftId = String(formData.get("shiftId"));
  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift || shift.status !== "OPEN") return;
  // Смена, у которой время начала прошло, сгорела: откликаться некуда.
  if (shift.shiftStart.getTime() <= Date.now()) return;

  if (shift.visibility === "AGENCIES_ONLY") {
    const hasAgency = await prisma.representation.findFirst({
      where: { workerId: user.id, status: "ACTIVE" },
      select: { id: true },
    });
    if (!hasAgency) return;
  }

  if (!user.workerProfile) redirect("/onboarding/worker");
  // Фото обязательно: заказчик нанимает человека, а не строку, и по безликим
  // откликам он просто не выбирает.
  if (!user.workerProfile.photoUrl) redirect("/profile?need=photo");

  // Финальный блок СБ (REJECTED) или Чёрный список отеля запрещают отклик
  // (не раскрываем кандидату факт отказа СБ через query-параметр ?error=blocked)
  if (shift.orgId) {
    const elig = await checkWorkerEligibility(shift.orgId, user.id);
    if (!elig.allowed) redirect(`/shift/${shiftId}`);
  }

  // Повторное нажатие не должно порождать второе письмо или 500 P2002
  const existing = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId, workerId: user.id } },
  });
  let application = existing;
  if (!application) {
    try {
      application = await prisma.application.create({
        data: {
          shiftId,
          workerId: user.id,
          initiator: "WORKER",
          payoutChannel: "JUMP_DIRECT",
        },
      });
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "P2002") {
        revalidatePath(`/shift/${shiftId}`);
        return;
      }
      throw err;
    }
  }

  // Сначала обновляем/создаём очередь СБ (в т.ч. перевод REVISION -> PENDING при повторной подаче),
  // и только потом запускаем добор автонайма.
  if (shift.orgId && (!existing || existing.status === "PENDING")) {
    await ensurePendingClearance(shift.orgId, user.id);
  }

  // Смена с авто-наймом, у которой окно сбора уже прошло, не ждёт человека:
  // подходящий отклик занимает свободное место сразу.
  await autoHireOnApplication(application.id);

  // Отклик сам говорит, на какой позиции человек готов работать — спрашивать
  // это отдельным списком при отклике на конкретную смену незачем.
  await prisma.workerSkill.upsert({
    where: { workerId_positionId: { workerId: user.id, positionId: shift.positionId } },
    update: {},
    create: { workerId: user.id, positionId: shift.positionId },
  });

  // Письмо после найма, а не до: иначе заказчика звали бы «посмотреть отклик»
  // на человека, которого автоматика уже взяла.
  if (!existing) {
    await notifyNewApplication(application.id);
    if (shift.orgId) {
      await notifySecurityPending({
        orgId: shift.orgId,
        workerId: user.id,
        shiftTitle: shift.title,
      }).catch((err) => logNonCriticalError("shift.apply.notifySecurity", err));
    }
  }

  revalidatePath(`/shift/${shiftId}`);
}
