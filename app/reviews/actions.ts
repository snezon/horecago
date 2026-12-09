"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { markOutcome, type Outcome } from "@/lib/domain/shift-outcome";
import { leaveReview } from "@/lib/domain/reviews";

export async function submitOutcome(formData: FormData) {
  const user = await requireUser();
  const appId = String(formData.get("appId"));
  const shiftId = String(formData.get("shiftId"));
  const outcome: Outcome =
    String(formData.get("outcome")) === "NO_SHOW" ? "NO_SHOW" : "SHOWED";

  await markOutcome(appId, user.id, outcome);
  revalidatePath(`/hr/shifts/${shiftId}`);
}

export async function submitReview(formData: FormData) {
  const user = await requireUser();
  const shiftId = String(formData.get("shiftId"));
  const rating = Number(formData.get("rating"));
  const text = String(formData.get("text") ?? "").trim() || null;
  const targetWorkerId = String(formData.get("targetWorkerId") ?? "").trim() || undefined;

  await leaveReview(shiftId, user.id, rating, text, new Date(), targetWorkerId);
  revalidatePath(`/shift/${shiftId}`);
  revalidatePath(`/hr/shifts/${shiftId}`);
}
