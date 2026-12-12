"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { agencyIdsOf, isAdmin } from "@/lib/domain/access";
import { canAccessSensitiveWorkerPii } from "@/lib/domain/contacts-access";
import { inviteWorker } from "@/lib/domain/representation";
import { parseEmailList, MAX_INVITES_PER_BATCH } from "@/lib/domain/emails";
import { isDisallowedPublicEmail } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Отправка синхронная внутри запроса — сотня писем упрётся в таймаут,
 * поэтому пачка ограничена. Лишние адреса не теряются молча: агентству
 * показывается, сколько не поместилось, чтобы отправить их следующей пачкой.
 */
export async function sendWorkerInvites(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "AGENCY") redirect("/");

  const [agencyId] = await agencyIdsOf(user.id);
  if (!agencyId) redirect("/onboarding/agency");

  // Защита от SMTP-спама с неподтверждённых самозарегистрированных агентств (M-1)
  if (!(await canAccessSensitiveWorkerPii(user.id, agencyId))) {
    redirect("/agency/workers?tab=invited&error=unverified_email");
  }

  const rl = checkRateLimit({
    key: `agency-invites:${agencyId}`,
    windowMs: 10 * 60_000,
    max: 3,
  });
  if (!rl.allowed) {
    redirect("/agency/workers?tab=invited&error=rate_limit");
  }

  const { emails, invalid } = parseEmailList(String(formData.get("emails") ?? ""));
  const filtered: string[] = [];
  let blockedCount = 0;
  for (const e of emails) {
    if (isDisallowedPublicEmail(e) || isAdmin(e)) {
      blockedCount++;
    } else {
      filtered.push(e);
    }
  }
  const list = filtered.slice(0, MAX_INVITES_PER_BATCH);

  let sent = 0;
  let failed = 0;
  for (const email of list) {
    // Один упавший адрес (например, сбой базы, а не почты) не должен
    // обрывать всю пачку — иначе агентство не увидит сводку даже по тем,
    // что уже обработались.
    try {
      const result = await inviteWorker(agencyId, email);
      if (result.delivery.ok) sent++;
      else failed++;
    } catch (e) {
      console.error("Не удалось обработать приглашение:", email, e);
      failed++;
    }
  }

  const skipped = filtered.length - list.length;
  revalidatePath("/agency/workers");
  redirect(
    `/agency/workers?ok=added&tab=invited&sent=${sent}&failed=${failed}&invalid=${invalid.length + blockedCount}&skipped=${skipped}`,
  );
}
