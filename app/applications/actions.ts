"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hireApplication } from "@/lib/domain/hiring";
import { notifyHired } from "@/lib/domain/hire-notice";
import { notify } from "@/lib/domain/notify";
import { ensurePendingClearance } from "@/lib/domain/clearances";
import { notifySecurityPending } from "@/lib/domain/operational-alerts";
import { shiftLabel } from "@/lib/datetime";
import { isShiftExpired } from "@/lib/domain/feed-days";

export async function acceptInvitation(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") return;

  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({
    where: { id: appId },
    include: { shift: true },
  });
  if (!app || app.workerId !== user.id) return;
  if (app.initiator !== "HR" || app.status !== "PENDING") return;

  const now = new Date();
  if (isShiftExpired(app.shift, now)) {
    redirect("/applications?error=expired");
  }

  const res = await hireApplication(appId, undefined, undefined, { now });
  if (res === "HIRED") {
    if (app.shift.orgId) {
      await ensurePendingClearance(app.shift.orgId, user.id).catch(() => {});
      await notifySecurityPending({
        orgId: app.shift.orgId,
        workerId: user.id,
        shiftTitle: app.shift.title,
      }).catch(() => {});
    }
    await notifyHired(appId).catch(() => {});
    const workerName = user.name?.trim() || "Исполнитель";
    await notify(app.shift.hrId, {
      kind: "HIRED",
      title: `✅ Приглашение принято: ${workerName}`,
      body: [
        `${workerName} подтвердил выход на смену «${app.shift.title}».`,
        `Когда: ${shiftLabel(app.shift.shiftStart, app.shift.shiftEnd)}`,
      ].join("\n"),
      url: `/hr/shifts/${app.shiftId}`,
      buttonText: "Открыть смену",
    }).catch(() => {});
    revalidatePath("/applications");
    revalidatePath("/my-shifts");
    revalidatePath(`/shift/${app.shiftId}`);
    redirect("/my-shifts");
  }

  revalidatePath("/applications");
  revalidatePath(`/shift/${app.shiftId}`);
  const errCode =
    res === "CONFLICT"
      ? "conflict"
      : res === "NO_SEATS"
        ? "no_seats"
        : "unavailable";
  redirect(`/applications?error=${errCode}`);
}

export async function declineInvitation(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") return;

  const appId = String(formData.get("appId"));
  const app = await prisma.application.findUnique({ where: { id: appId } });
  if (!app || app.workerId !== user.id) return;
  if (app.initiator !== "HR" || app.status !== "PENDING") return;

  await prisma.application.updateMany({
    where: {
      id: appId,
      workerId: user.id,
      initiator: "HR",
      status: "PENDING",
    },
    data: { status: "REJECTED" },
  });
  revalidatePath("/applications");
  revalidatePath(`/shift/${app.shiftId}`);
}
