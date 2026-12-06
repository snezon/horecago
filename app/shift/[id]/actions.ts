"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { autoHireOnApplication } from "@/lib/domain/auto-hire";
import { notifyNewApplication } from "@/lib/domain/application-notice";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";
import { checkWorkerEligibility } from "@/lib/domain/vms";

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
  if (shift.orgId) {
    const elig = await checkWorkerEligibility(shift.orgId, user.id);
    if (!elig.allowed) return;
  }

  // Повторное нажатие не должно порождать второе письмо заказчику, поэтому
  // отличаем новый отклик от уже существующего, а не полагаемся на upsert.
  const existing = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId, workerId: user.id } },
  });
  const application =
    existing ??
    (await prisma.application.create({
      data: {
        shiftId,
        workerId: user.id,
        initiator: "WORKER",
        payoutChannel: "JUMP_DIRECT",
      },
    }));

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
      const existingClearance = await prisma.workerOrgClearance.findUnique({
        where: { orgId_workerId: { orgId: shift.orgId, workerId: user.id } },
        select: { sbStatus: true },
      });
      if (!existingClearance) {
        await prisma.workerOrgClearance.create({
          data: { orgId: shift.orgId, workerId: user.id, sbStatus: "PENDING", listStatus: "NONE" },
        });
      } else if (existingClearance.sbStatus === "REVISION") {
        await prisma.workerOrgClearance.update({
          where: { orgId_workerId: { orgId: shift.orgId, workerId: user.id } },
          data: { sbStatus: "PENDING", sbReason: null },
        });
      }
      await notifySecurityPending({
        orgId: shift.orgId,
        workerId: user.id,
        shiftTitle: shift.title,
      }).catch(() => {});
    }
  }

  revalidatePath(`/shift/${shiftId}`);
}
