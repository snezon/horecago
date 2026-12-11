"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";
import { checkLiveFnsNpd, syncContractorToJump } from "@/lib/domain/jump-finance";
import { normalizePhone } from "@/lib/format";

export async function saveWorkerPayoutRequisitesAction(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");

  const fullName = String(formData.get("fullName") ?? "").trim().slice(0, 120);
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const birthDate = String(formData.get("birthDate") ?? "").trim().slice(0, 10) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;

  const rawTaxStatus = String(formData.get("taxStatus") ?? "NPD");
  const taxStatus: "NPD" | "IP_NPD" | "IP" =
    rawTaxStatus === "IP" ? "IP" : rawTaxStatus === "IP_NPD" ? "IP_NPD" : "NPD";
  const rawMethod = String(formData.get("payoutMethod") ?? "SBP");
  const payoutMethod =
    taxStatus === "IP" || rawMethod === "BANK_ACCOUNT" ? "BANK_ACCOUNT" : "SBP";
  const rawPayoutPhone = String(formData.get("payoutPhone") ?? "").trim();
  const payoutPhone = rawPayoutPhone ? normalizePhone(rawPayoutPhone) || rawPayoutPhone : null;
  const payoutBankName = String(formData.get("payoutBankName") ?? "").trim().slice(0, 80) || null;
  const payoutBankAccount =
    normalizeDigits(String(formData.get("payoutBankAccount") ?? ""), 20) || null;
  const payoutBankBik = normalizeDigits(String(formData.get("payoutBankBik") ?? ""), 9) || null;

  if (inn && !validateRussianInn(inn)) {
    redirect("/finance?error=invalid_inn#requisites");
  }
  if (payoutMethod === "SBP" && (!payoutPhone || payoutPhone.replace(/\D/g, "").length < 10)) {
    redirect("/finance?error=invalid_sbp#requisites");
  }
  if (
    payoutMethod === "BANK_ACCOUNT" &&
    (!payoutBankAccount || payoutBankAccount.length !== 20 || !payoutBankBik || payoutBankBik.length !== 9)
  ) {
    redirect("/finance?error=invalid_bank#requisites");
  }

  let npdStatus: string | undefined;
  let jumpContractorId: string | undefined;
  let jumpNotice = "saved";

  if (inn && validateRussianInn(inn)) {
    const syncRes = await syncContractorToJump({
      fullName: fullName || user.name || user.email,
      phone: payoutPhone || user.phone || "",
      inn,
      taxStatus,
      birthDate,
      passportSeries,
      passportNumber,
      homeAddress: user.workerProfile?.homeAddress,
    });
    if (syncRes.npdStatus !== "UNKNOWN") {
      npdStatus = syncRes.npdStatus;
    } else {
      const fns = await checkLiveFnsNpd(inn);
      if (fns.status !== "UNKNOWN") npdStatus = fns.status;
    }
    if (syncRes.contractorId) {
      jumpContractorId = syncRes.contractorId;
      jumpNotice = "synced";
    }
  }

  await prisma.$transaction(async (tx) => {
    if (fullName) {
      await tx.user.update({ where: { id: user.id }, data: { name: fullName } });
    }
    await tx.workerProfile.upsert({
      where: { userId: user.id },
      update: {
        inn,
        taxStatus,
        birthDate,
        passportSeries,
        passportNumber,
        payoutMethod,
        payoutPhone,
        payoutBankName,
        payoutBankAccount,
        payoutBankBik,
        jumpRequisiteId: null, // сбрасываем кеш реквизита Jump при обновлении реквизитов
        ...(npdStatus ? { npdStatus } : {}),
        ...(jumpContractorId ? { jumpContractorId } : {}),
      },
      create: {
        userId: user.id,
        inn,
        taxStatus,
        birthDate,
        passportSeries,
        passportNumber,
        payoutMethod,
        payoutPhone,
        payoutBankName,
        payoutBankAccount,
        payoutBankBik,
        npdStatus: npdStatus ?? null,
        jumpContractorId: jumpContractorId ?? null,
      },
    });
  });

  revalidatePath("/finance");
  revalidatePath("/profile");
  redirect(`/finance?status=${jumpNotice}#requisites`);
}
