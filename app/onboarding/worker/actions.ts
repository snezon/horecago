"use server";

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
import { parseCoord } from "@/lib/format";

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
  const phone = String(formData.get("phone") ?? "").trim();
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
  let npdStatus: string | undefined;
  let jumpContractorId: string | undefined;
  if (inn && validateRussianInn(inn)) {
    const jumpRes = await syncContractorToJump({
      fullName: name || user.email,
      phone,
      inn,
      birthDate,
      passportSeries,
      passportNumber,
      homeAddress,
    });
    if (jumpRes.npdStatus !== "UNKNOWN") npdStatus = jumpRes.npdStatus;
    if (jumpRes.contractorId) jumpContractorId = jumpRes.contractorId;
  }
  const metro = formatMetroSelection(
    await resolveStations(city, String(formData.get("metro") ?? "")),
  );
  const about = String(formData.get("about") ?? "").trim();
  const minPaymentRaw = String(formData.get("minPayment") ?? "").trim();
  const minPayment = minPaymentRaw ? Math.max(0, Number(minPaymentRaw)) : null;
  const { hasMedBook, medBookExpiresAt } = resolveMedBook(
    Boolean(formData.get("hasMedBook")),
    String(formData.get("medBookExpiresAt") ?? ""),
  );
  // Три состояния, а не галочка: «не указано» — честный ответ, пока человек
  // не выбрал, и заказчик видит именно его, а не молчаливое «не гражданин».
  const firstTime = !user.workerProfile;
  const needsPhoto = !user.workerProfile?.photoUrl;

  const citizenshipRaw = String(formData.get("citizenship") ?? "");
  const isRussianCitizen =
    citizenshipRaw === "RU" ? true : citizenshipRaw === "OTHER" ? false : null;
  // Гражданину разрешение не нужно — не храним лишнего.
  const hasWorkPermit = isRussianCitizen === true
    ? false
    : Boolean(formData.get("hasWorkPermit"));
  const skills = formData.getAll("skills").map((v) => Number(v)).filter(Boolean);

  await prisma.user.update({ where: { id: user.id }, data: { name, phone } });
  await prisma.workerProfile.upsert({
    where: { userId: user.id },
    update: {
      city,
      homeAddress,
      ...(homeLat !== null ? { homeLat } : {}),
      ...(homeLng !== null ? { homeLng } : {}),
      ...(inn ? { inn } : {}),
      ...(birthDate ? { birthDate } : {}),
      ...(passportSeries ? { passportSeries } : {}),
      ...(passportNumber ? { passportNumber } : {}),
      ...(medBookNumber ? { medBookNumber } : {}),
      ...(npdStatus ? { npdStatus } : {}),
      ...(jumpContractorId ? { jumpContractorId } : {}),
      metro,
      about,
      minPayment,
      hasMedBook: hasMedBook || Boolean(medBookNumber),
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
      medBookNumber,
      npdStatus: npdStatus ?? null,
      jumpContractorId: jumpContractorId ?? null,
      metro,
      about,
      minPayment,
      hasMedBook: hasMedBook || Boolean(medBookNumber),
      medBookExpiresAt,
      isRussianCitizen,
      hasWorkPermit,
    },
  });
  await reindexWorker(user.id, city, metro);
  await prisma.workerSkill.deleteMany({ where: { workerId: user.id } });
  if (skills.length) {
    await prisma.workerSkill.createMany({
      data: skills.map((positionId) => ({ workerId: user.id, positionId })),
    });
  }

  if (consentTicked) {
    await recordConsent(user.id);
  }

  // Из профиля остаёмся на /profile с подтверждением.
  // При онбординге (в т.ч. из Mini App) без фото ведём в профиль загрузить фото и задать пароль.
  if (fromProfile) {
    redirect("/profile?saved=1");
  }
  redirect(firstTime || needsPhoto ? "/profile?welcome=1" : "/feed");
}
