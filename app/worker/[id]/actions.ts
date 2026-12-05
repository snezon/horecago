"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isRepresented } from "@/lib/domain/representation";
import { getHotelContext } from "@/lib/domain/permissions";
import { createNotification } from "@/lib/domain/notifications";

export async function inviteWorker(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("AGENCIES")) redirect("/hr");

  const workerId = String(formData.get("workerId"));
  const shiftId = String(formData.get("shiftId"));
  const message = String(formData.get("message") ?? "").trim() || null;

  const shift = await prisma.shift.findFirst({
    where: { id: shiftId, orgId: ctx.org.id, status: "OPEN" },
  });
  if (!shift) {
    redirect(`/worker/${workerId}`);
  }

  if (await isRepresented(workerId)) {
    redirect(`/worker/${workerId}?error=represented`);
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

    await prisma.workerOrgClearance.upsert({
      where: { orgId_workerId: { orgId: ctx.org.id, workerId } },
      update: {},
      create: {
        orgId: ctx.org.id,
        workerId,
        sbStatus: "PENDING",
        listStatus: "NONE",
      },
    });

    await createNotification({
      userId: workerId,
      kind: "SHIFT_INVITED",
      title: `Приглашение на смену: ${shift.title}`,
      body: `Отель «${ctx.org.name}» приглашает вас на смену. Подтвердите участие в карточке смены.`,
      url: `/shift/${shift.id}`,
    }).catch(() => {});
  }

  revalidatePath(`/worker/${workerId}`);
  revalidatePath(`/hr/shifts/${shift.id}`);
  redirect(`/worker/${workerId}?invited=1`);
}
