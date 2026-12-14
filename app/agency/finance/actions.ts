"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAgencyContext } from "@/lib/guards";
import { createAgencyPayoutRequest } from "@/lib/domain/agency-payouts";

export async function requestAgencyPayoutAction() {
  const { user, agencyId } = await requireAgencyContext();

  const res = await createAgencyPayoutRequest({
    agencyOrgId: agencyId,
    requestedByUserId: user.id,
    sendTelegram: true,
  });

  revalidatePath("/agency/finance");
  revalidatePath("/admin");

  if (!res.ok) {
    if (res.code === "MISSING_REQUISITES") {
      redirect("/agency/finance?payoutErr=requisites");
    }
    redirect("/agency/finance?payoutErr=empty");
  }

  redirect(`/agency/finance?payoutOk=${encodeURIComponent(res.requestNumber)}`);
}
