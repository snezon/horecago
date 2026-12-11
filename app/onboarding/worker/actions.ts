"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasConsent, needsConsentCheckbox, recordConsent } from "@/lib/domain/consent";
import { resolveMedBook } from "@/lib/domain/med-book";
import { resolveStations } from "@/lib/domain/metro";
import { reindexWorker } from "@/lib/domain/worker-index";
import { formatMetroSelection } from "@/lib/domain/metro-input";
import { geocodeAddress } from "@/lib/domain/geo";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";
import { syncContractorToJump } from "@/lib/domain/jump-finance";
import { normalizePhone, parseCoord } from "@/lib/format";
import { resubmitRevisionClearances } from "@/lib/domain/clearances";
import { parseWorkerGrade } from "@/lib/domain/grades";

export async function saveWorkerOnboarding(formData: FormData) {
  const user = await requireUser();
  if (user.role !== "WORKER") redirect("/");

  const fromProfile = formData.get("fromProfile") === "1";
  const consentTicked = Boolean(formData.get("consent"));
  const alreadyConsented = await hasConsent(user.id);
  if (needsConsentCheckbox(alreadyConsented, consentTicked)) {
    redirect(fromProfile ? "/profile?error=consent" : "/onboarding/worker?error=consent");
  }

  const name = String(formData.get("name") ?? "").trim();
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) || rawPhone : "";
  const city = String(formData.get("city") ?? "").trim().slice(0, 80);
  const homeAddress = String(formData.get("homeAddress") ?? "").trim().slice(0, 200) || null;
  let homeLat = parseCoord(formData.get("homeLat"));
  let homeLng = parseCoord(formData.get("homeLng"));
  if (homeAddress && (homeLat === null || homeLng === null)) {
    const geo = await geocodeAddress(homeAddress, city);
    if (geo) {
      homeLat = geo.lat;
      homeLng = geo.lng;
    }
  }
  const inn = normalizeDigits(String(formData.get("inn") ?? ""), 12) || null;
  const birthDate = String(formData.get("birthDate") ?? "").trim().slice(0, 10) || null;
  const passportSeries = normalizeDigits(String(formData.get("passportSeries") ?? ""), 4) || null;
  const passportNumber = normalizeDigits(String(formData.get("passportNumber") ?? ""), 6) || null;
  const medBookNumber = String(formData.get("medBookNumber") ?? "").trim().slice(0, 40) || null;
  const prevInn = user.workerProfile?.inn ?? null;
  const innChanged = (inn ?? null) !== prevInn;
  let npdStatus: string | undefined;
  let jumpContractorId: string | undefined;
  let freshJumpSync = false;
  let jumpSyncOutcome: "ok" | "fail" | null = null;
  let jumpSyncMessage: string | null = null;
  if (inn && validateRussianInn(inn)) {
    const canLiveJump =
      Boolean(user.emailVerifiedAt) ||
      user.email.toLowerCase().endsWith("@miniapp.horecago.local");
    if (canLiveJump) {
      const taxStatusRaw = user.workerProfile?.taxStatus;
      const taxStatus =
        taxStatusRaw === "IP" || taxStatusRaw === "IP_NPD" ? taxStatusRaw : "NPD";
      const jumpRes = await syncContractorToJump({
        fullName: name || user.email,
        phone,
        inn,
        taxStatus,
        birthDate,
        passportSeries,
        passportNumber,
        homeAddress,
      });
      if (jumpRes.npdStatus !== "UNKNOWN") {
        npdStatus = jumpRes.npdStatus;
        freshJumpSync = true;
      }
      if (jumpRes.contractorId) {
        jumpContractorId = jumpRes.contractorId;
        freshJumpSync = true;
      }
      jumpSyncOutcome = jumpRes.ok && jumpRes.contractorId ? "ok" : "fail";
      jumpSyncMessage = jumpRes.message;
    } else {
      jumpSyncOutcome = "fail";
      jumpSyncMessage = "Подтвердите почту в профиле, чтобы синхронизировать данные с Jump.Finance";
    }
  }
  const metro = formatMetroSelection(
    await resolveStations(city, String(formData.get("metro") ?? "")),
  );
  const about = String(formData.get("about") ?? "").trim();
  const minPaymentRaw = String(formData.get("minPayment") ?? "").trim();
  const minPaymentNum = minPaymentRaw ? Number(minPaymentRaw) : NaN;
  const minPayment =
    Number.isFinite(minPaymentNum) && minPaymentNum >= 0
      ? Math.min(1_000_000, Math.round(minPaymentNum))
      : null;
  const hasMedBookTicked = Boolean(formData.get("hasMedBook"));
  const { hasMedBook, medBookExpiresAt } = resolveMedBook(
    hasMedBookTicked,
    String(formData.get("medBookExpiresAt") ?? ""),
  );
  // Сохраняем введённый вручную номер ЛМК, даже если галочка снята (при этом hasMedBook/срок
  // всё равно контролируются через resolveMedBook, чтобы не возрождать просроченную ЛМК).
  const effectiveMedBookNumber = medBookNumber;
  const firstTime = !user.workerProfile;
  const needsPhoto = !user.workerProfile?.photoUrl;

  const citizenshipRaw = String(formData.get("citizenship") ?? "");
  const isRussianCitizen =
    citizenshipRaw === "RU" ? true : citizenshipRaw === "OTHER" ? false : null;
  // Гражданину разрешение не нужно — не храним лишнего.
  const hasWorkPermit = isRussianCitizen === true
    ? false
    : Boolean(formData.get("hasWorkPermit"));
  const rawSkills = Array.from(
    new Set(
      formData
        .getAll("skills")
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );
  const validSkills = rawSkills.length
    ? (
        await prisma.position.findMany({
          where: { id: { in: rawSkills } },
          select: { id: true },
        })
      ).map((p) => p.id)
    : [];

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { name, phone } });
    await tx.workerProfile.upsert({
      where: { userId: user.id },
      update: {
        city,
        homeAddress,
        homeLat: homeAddress ? homeLat : null,
        homeLng: homeAddress ? homeLng : null,
        inn,
        birthDate,
        passportSeries,
        passportNumber,
        medBookNumber: effectiveMedBookNumber,
        ...(innChanged && !freshJumpSync
          ? { npdStatus: null, jumpContractorId: null }
          : {
              ...(npdStatus ? { npdStatus } : {}),
              ...(jumpContractorId ? { jumpContractorId } : {}),
            }),
        metro,
        about,
        minPayment,
        hasMedBook,
        medBookExpiresAt,
        isRussianCitizen,
        hasWorkPermit,
      },
      create: {
        userId: user.id,
        city,
        homeAddress,
        homeLat,
        homeLng,
        inn,
        birthDate,
        passportSeries,
        passportNumber,
        medBookNumber: effectiveMedBookNumber,
        npdStatus: npdStatus ?? null,
        jumpContractorId: jumpContractorId ?? null,
        metro,
        about,
        minPayment,
        hasMedBook,
        medBookExpiresAt,
        isRussianCitizen,
        hasWorkPermit,
      },
    });
    await tx.workerSkill.deleteMany({ where: { workerId: user.id } });
    if (validSkills.length) {
      await tx.workerSkill.createMany({
        data: validSkills.map((positionId) => ({
          workerId: user.id,
          positionId,
          grade: parseWorkerGrade(formData.get(`skillGrade_${positionId}`)) ?? "NOVICE",
        })),
      });
    }
  });
  await reindexWorker(user.id, city, metro);
  // UX-1: если по кандидату СБ ранее вернула REVISION, возвращаем анкету в очередь СБ после обновления профиля
  await resubmitRevisionClearances(user.id).catch(() => {});

  if (consentTicked) {
    await recordConsent(user.id);
  }

  revalidatePath("/profile");
  revalidatePath("/finance");
  revalidatePath("/feed");

  // Из профиля остаёмся на /profile с подтверждением и статусом Jump.Finance.
  // При онбординге (в т.ч. из Mini App) без фото ведём в профиль загрузить фото и задать пароль.
  if (fromProfile) {
    const qs = new URLSearchParams({ saved: "1" });
    if (jumpSyncOutcome) qs.set("jump", jumpSyncOutcome);
    if (jumpSyncMessage && jumpSyncOutcome === "fail") {
      qs.set("jumpMsg", jumpSyncMessage.slice(0, 180));
    }
    redirect(`/profile?${qs.toString()}`);
  }
  redirect(firstTime || needsPhoto ? "/profile?welcome=1" : "/feed");
}
