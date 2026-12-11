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
import { isShiftExpired } from "@/lib/domain/feed-days";
import { checkGradeEligibility } from "@/lib/domain/grades";
import { findOverlappingHiredShift } from "@/lib/domain/availability";
import { logNonCriticalError } from "@/lib/guards";

export async function applyToShift(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");

  const shiftId = String(formData.get("shiftId"));
  const shift = await prisma.shift.findUnique({ where: { id: shiftId } });
  if (!shift || shift.status !== "OPEN") return;
  // Почасовая сгорает после старта; многодневная DAILY открыта, пока не завершилась.
  if (isShiftExpired(shift)) return;

  // H-17: на смены AGENCIES_ONLY нельзя откликаться напрямую с JUMP_DIRECT в обход биллинга агентства
  if (shift.visibility === "AGENCIES_ONLY") {
    redirect(`/shift/${shiftId}?notice=agency_only`);
  }

  if (!user.workerProfile) redirect("/onboarding/worker");
  // Фото обязательно: заказчик нанимает человека, а не строку, и по безликим
  // откликам он просто не выбирает.
  if (!user.workerProfile.photoUrl) redirect("/profile?need=photo");

  // Проверка грейда исполнителя по специальности смены (минимальный порог опыта)
  if (shift.requiredGrade) {
    const workerSkill = await prisma.workerSkill.findUnique({
      where: { workerId_positionId: { workerId: user.id, positionId: shift.positionId } },
      select: { grade: true },
    });
    const gradeCheck = checkGradeEligibility(shift.requiredGrade, workerSkill?.grade);
    if (!gradeCheck.allowed) {
      redirect(`/shift/${shiftId}?notice=grade_mismatch`);
    }
  }

  // Финальный блок СБ (REJECTED) или Чёрный список отеля запрещают отклик
  // (нейтральное уведомление без раскрытия решения СБ и без тихой перезагрузки)
  if (shift.hrId === user.id) {
    redirect(`/shift/${shiftId}?notice=unavailable`);
  }
  if (shift.orgId) {
    // FIN-3: сотрудник отеля не может откликаться на смены своего же отеля
    const ownOrgMember = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: user.id, orgId: shift.orgId } },
      select: { userId: true },
    });
    if (ownOrgMember) redirect(`/shift/${shiftId}?notice=unavailable`);

    const elig = await checkWorkerEligibility(shift.orgId, user.id);
    if (!elig.allowed) redirect(`/shift/${shiftId}?notice=unavailable`);
  }

  // Повторное нажатие не должно порождать второе письмо или 500 P2002
  const existing = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId, workerId: user.id } },
  });
  if (!existing) {
    // Запрет отклика, если на эти даты и время уже есть подтверждённая (HIRED) смена
    const conflict = await findOverlappingHiredShift(
      user.id,
      shift.shiftStart,
      shift.shiftEnd,
      shift.id,
    );
    if (conflict) {
      redirect(`/shift/${shiftId}?notice=time_conflict`);
    }
  }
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

/** Отзыв собственной неподтверждённой заявки (PENDING) соискателем. */
export async function withdrawApplication(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");

  const appId = String(formData.get("appId") ?? "").trim();
  if (!appId) return;
  const app = await prisma.application.findUnique({
    where: { id: appId },
    select: { shiftId: true, workerId: true, status: true, initiator: true },
  });
  if (!app || app.workerId !== user.id || app.status !== "PENDING" || app.initiator !== "WORKER") {
    return;
  }
  // Атомарное удаление только в статусе PENDING — защищает от TOCTOU-гонки с параллельным hireApplication
  const deleted = await prisma.application.deleteMany({
    where: { id: appId, workerId: user.id, status: "PENDING", initiator: "WORKER" },
  });
  revalidatePath(`/shift/${app.shiftId}`);
  revalidatePath("/applications");
  revalidatePath("/my-shifts");
  if (deleted.count === 0) {
    redirect(`/shift/${app.shiftId}`);
  }
  redirect(`/shift/${app.shiftId}?notice=withdrawn`);
}
