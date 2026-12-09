"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { isRepresented } from "@/lib/domain/representation";
import { checkWorkerEligibility } from "@/lib/domain/vms";
import { notify } from "@/lib/domain/notify";
import { requireHotelPermission, logNonCriticalError } from "@/lib/guards";

export async function inviteWorker(formData: FormData) {
  const { ctx } = await requireHotelPermission("AGENCIES");

  const workerId = String(formData.get("workerId") ?? "").trim();
  const shiftId = String(formData.get("shiftId") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim().slice(0, 500) || null;
  if (!workerId || !shiftId) redirect("/hr");
  const safeWorkerSlug = encodeURIComponent(workerId);

  const [shift, targetWorker] = await Promise.all([
    prisma.shift.findFirst({
      where: { id: shiftId, orgId: ctx.org.id, status: "OPEN", shiftStart: { gt: new Date() } },
    }),
    prisma.user.findFirst({
      where: { id: workerId, role: "WORKER" },
      select: { id: true },
    }),
  ]);
  if (!shift || !targetWorker) {
    redirect(`/worker/${safeWorkerSlug}`);
  }

  const elig = await checkWorkerEligibility(ctx.org.id, workerId);
  if (!elig.allowed) {
    redirect(`/worker/${safeWorkerSlug}?error=blocked`);
  }

  if (await isRepresented(workerId)) {
    redirect(`/worker/${safeWorkerSlug}?error=represented`);
  }

  // Idempotent: don't duplicate if invitation/application already exists
  const existing = await prisma.application.findUnique({
    where: { shiftId_workerId: { shiftId, workerId } },
  });
  if (!existing) {
    await prisma.application.create({
      data: {
        shiftId,
        workerId,
        initiator: "HR",
        message,
        status: "PENDING",
        payoutChannel: "JUMP_DIRECT",
      },
    });

    // 152-ФЗ: не создаём WorkerOrgClearance до согласия работника на приглашение

    await notify(workerId, {
      kind: "SHIFT_INVITED",
      title: `Приглашение на смену: ${shift.title}`,
      body: `Отель «${ctx.org.name}» приглашает вас на смену. Подтвердите участие в карточке смены.`,
      url: `/shift/${shift.id}`,
      buttonText: "Открыть смену",
    }).catch((err) => logNonCriticalError("worker.invite.notify", err));
  }

  revalidatePath(`/worker/${safeWorkerSlug}`);
  revalidatePath(`/hr/shifts/${shift.id}`);
  redirect(`/worker/${safeWorkerSlug}?invited=1`);
}
