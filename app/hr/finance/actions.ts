"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { billableHoursOf, effectiveHourlyRate } from "@/lib/domain/vms";
import { formatRub } from "@/lib/datetime";
import { notify } from "@/lib/domain/notify";
import { logNonCriticalError } from "@/lib/guards";

export async function payDirectShiftAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const appId = String(formData.get("applicationId") ?? "").trim();
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  if (!appId) return;

  const app = await prisma.application.findFirst({
    where: {
      id: appId,
      agencyId: null,
      status: "HIRED",
      shift: { orgId: ctx.org.id, status: { not: "CANCELLED" } },
    },
    include: {
      shift: { include: { position: true } },
    },
  });
  if (!app) return;
  if (!app.supervisorConfirmedAt && app.outcome !== "SHOWED") {
    redirect(`/hr/finance?from=${fromStr}&to=${toStr}&error=not_closed`);
  }

  const updated = await prisma.application.updateMany({
    where: {
      id: app.id,
      agencyId: null,
      status: "HIRED",
      payoutStatus: { not: "PAID" },
    },
    data: { payoutStatus: "PAID" },
  });

  if (updated.count > 0) {
    const hours = billableHoursOf(app, app.shift);
    const rate = effectiveHourlyRate(app, app.shift);
    const amount = Math.round(hours * rate);
    await notify(app.workerId, {
      kind: "PAYOUT_SENT",
      title: `💸 Выплата отправлена: ${formatRub(amount)} ₽`,
      body: [
        `Отель «${ctx.org.name}» оплатил вашу смену «${app.shift.title}» (${hours} ч).`,
        `Сумма: ${formatRub(amount)} ₽ (100% ставки, без удержаний).`,
        "Чек самозанятого (НПД) формируется в «Мой налог» / Jump.Finance на ИНН заказчика.",
      ].join("\n"),
      url: "/finance",
      buttonText: "Открыть финансы",
    }).catch((err) => logNonCriticalError("hr.finance.payDirectShift.notify", err));
  }

  revalidatePath("/hr/finance");
  revalidatePath("/hr/timesheet");
  revalidatePath("/hr/checkin");
  revalidatePath("/finance");
  redirect(`/hr/finance?from=${fromStr}&to=${toStr}&paid=1`);
}

export async function payAllDirectForWorkerAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "HR") redirect("/");
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) redirect("/hr");

  const workerId = String(formData.get("workerId") ?? "").trim();
  const appIds = formData
    .getAll("applicationIds")
    .map((v) => String(v).trim())
    .filter(Boolean);
  const fromStr = String(formData.get("from") ?? "").trim();
  const toStr = String(formData.get("to") ?? "").trim();
  if (!workerId || appIds.length === 0) return;

  const apps = await prisma.application.findMany({
    where: {
      id: { in: appIds },
      workerId,
      agencyId: null,
      status: "HIRED",
      payoutStatus: { not: "PAID" },
      OR: [{ supervisorConfirmedAt: { not: null } }, { outcome: "SHOWED" }],
      shift: { orgId: ctx.org.id, status: { not: "CANCELLED" } },
    },
    include: { shift: true },
  });
  if (apps.length === 0) {
    redirect(`/hr/finance?from=${fromStr}&to=${toStr}`);
  }

  await prisma.application.updateMany({
    where: { id: { in: apps.map((a) => a.id) }, payoutStatus: { not: "PAID" } },
    data: { payoutStatus: "PAID" },
  });

  const totalAmount = Math.round(
    apps.reduce(
      (sum, a) => sum + billableHoursOf(a, a.shift) * effectiveHourlyRate(a, a.shift),
      0,
    ),
  );
  await notify(workerId, {
    kind: "PAYOUT_SENT",
    title: `💸 Выплата отправлена: ${formatRub(totalAmount)} ₽`,
    body: [
      `Отель «${ctx.org.name}» оплатил ваши отработанные смены (${apps.length} шт.).`,
      `Итого к зачислению: ${formatRub(totalAmount)} ₽ (100% ставки).`,
    ].join("\n"),
    url: "/finance",
    buttonText: "Открыть финансы",
  }).catch((err) => logNonCriticalError("hr.finance.payAllDirect.notify", err));

  revalidatePath("/hr/finance");
  revalidatePath("/hr/timesheet");
  revalidatePath("/hr/checkin");
  revalidatePath("/finance");
  redirect(`/hr/finance?from=${fromStr}&to=${toStr}&paid=${apps.length}`);
}
