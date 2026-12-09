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

export async function submitReview(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  const user = await requireUser();
  const shiftId = String(formData.get("shiftId"));
  const rating = Number(formData.get("rating"));
  const text = String(formData.get("text") ?? "").trim() || null;
  const targetWorkerId = String(formData.get("targetWorkerId") ?? "").trim() || undefined;

  const res = await leaveReview(shiftId, user.id, rating, text, new Date(), targetWorkerId);
  if (res !== "OK") {
    const messages: Record<string, string> = {
      BAD_RATING: "Выберите оценку от 1 до 5 звёзд.",
      TOO_LATE: "Окно для отзыва (30 дней после смены) уже закрылось.",
      DUPLICATE: "Вы уже оставили отзыв по этой смене.",
      ALREADY_LEFT: "Вы уже оставили отзыв по этой смене.",
      NO_SHOW: "Отзыв недоступен для смен с отметкой «Не вышел».",
      NOT_FINISHED: "Отзыв можно оставить после завершения смены и подтверждения выхода.",
      NOT_PARTICIPANT: "У вас нет доступа для отзыва по этой смене.",
      NOT_FOUND: "Смена не найдена.",
    };
    return { ok: false, error: messages[res] ?? "Не удалось сохранить отзыв." };
  }
  revalidatePath(`/shift/${shiftId}`);
  revalidatePath(`/hr/shifts/${shiftId}`);
  return { ok: true };
}
