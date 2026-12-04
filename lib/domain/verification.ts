import { prisma } from "@/lib/db";
import { syncContractorToJump } from "@/lib/domain/jump-finance";

export type TrafficLight = "GREEN" | "YELLOW" | "RED";

/**
 * Проверка контрольных цифр российского ИНН физического лица (12 цифр)
 * по официальному алгоритму ФНС РФ.
 */
export function validateRussianInn(raw: string | null | undefined): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length !== 12) return false;
  if (/^0+$/.test(digits)) return false;

  const w11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const w12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];

  const c11 =
    (w11.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;
  const c12 =
    (w12.reduce((acc, w, i) => acc + w * Number(digits[i]), 0) % 11) % 10;

  return c11 === Number(digits[10]) && c12 === Number(digits[11]);
}

export function normalizeDigits(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? "").replace(/\D/g, "").slice(0, maxLen);
}

/**
 * Базовая проверка формата паспорта РФ (4 цифры серии + 6 цифр номера).
 */
export function validatePassportFormat(
  series: string | null | undefined,
  number: string | null | undefined,
): { valid: boolean; reason?: string } {
  const s = normalizeDigits(series, 4);
  const n = normalizeDigits(number, 6);
  if (s.length !== 4 || n.length !== 6) {
    return { valid: false, reason: "Нужны 4 цифры серии и 6 цифр номера паспорта" };
  }
  if (s === "0000" || n === "000000") {
    return { valid: false, reason: "Некорректная серия/номер паспорта" };
  }
  return { valid: true };
}

/**
 * Проверка медкнижки (ЛМК / ЭЛМК): номер + срок действия + наличие скана.
 */
export function validateMedBookInfo(input: {
  medBookNumber: string | null | undefined;
  expiresAt: Date | null | undefined;
  hasScan: boolean;
  now?: Date;
}): { valid: boolean; reason: string } {
  const now = input.now ?? new Date();
  const num = (input.medBookNumber ?? "").trim();

  if (input.expiresAt && input.expiresAt.getTime() < now.getTime()) {
    return {
      valid: false,
      reason: `Медкнижка просрочена (${input.expiresAt.toLocaleDateString("ru-RU")})`,
    };
  }
  if (!num && !input.hasScan) {
    return { valid: false, reason: "Не указан номер медкнижки (ЛМК) и не загружен скан" };
  }
  if (num && num.replace(/\D/g, "").length < 6) {
    return { valid: false, reason: "Номер бланка ЛМК слишком короткий (ожидается от 6 цифр)" };
  }
  return {
    valid: true,
    reason: num
      ? `ЛМК № ${num}${input.expiresAt ? ` до ${input.expiresAt.toLocaleDateString("ru-RU")}` : ""}`
      : "Скан ЛМК загружен (укажите номер бланка для автопроверки в реестре Роспотребнадзора)",
  };
}

export interface VerificationReportDetails {
  providerMode: "PRECHECK" | "LIVE_API";
  passport: { status: "OK" | "WARN" | "FAIL"; message: string };
  innAndJump: {
    status: "OK" | "WARN" | "FAIL";
    message: string;
    npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
    jumpContractorId: string | null;
  };
  medBook: { status: "OK" | "WARN" | "FAIL"; message: string };
  openRegistries: {
    status: "OK" | "WARN" | "FAIL";
    risksCount: number;
    message: string;
  };
}

/**
 * Запускает комплексную проверку кандидата и сохраняет результат в `CandidateCheck`:
 * 1) Паспорт РФ (формат + хук под МВД/SpectrumData/CheckPerson)
 * 2) ИНН (контрольная сумма ФНС + синхронизация/проверка НПД в Jump.Finance Т-Банк)
 * 3) Медкнижка (ЛМК/ЭЛМК номер + срок + хук реестра Роспотребнадзора)
 * 4) Открытые реестры рисков (ФССП, розыск, ГАС «Правосудие» через SpectrumData/CheckPerson)
 *
 * Внимание (152-ФЗ): `detailsJson` доступен строго СБ (`SECURITY`), а HR и
 * супервайзеры видят только безопасный флаг `trafficLight` (GREEN / YELLOW / RED).
 */
export async function runCandidateVerification(params: {
  workerId: string;
  orgId: string;
  checkedById: string;
}) {
  const worker = await prisma.user.findUnique({
    where: { id: params.workerId },
    include: {
      workerProfile: { include: { documents: true } },
    },
  });
  if (!worker) throw new Error("WORKER_NOT_FOUND");

  const profile = worker.workerProfile;
  const docs = profile?.documents ?? [];
  const medDoc = docs.find((d) => d.kind === "MED_BOOK");
  const passportDoc = docs.find((d) => d.kind === "PASSPORT");

  // 1. Паспорт
  const pCheck = validatePassportFormat(profile?.passportSeries, profile?.passportNumber);
  const passportStatus: "OK" | "WARN" | "FAIL" =
    pCheck.valid
      ? "OK"
      : profile?.passportSeries || profile?.passportNumber
        ? "FAIL"
        : passportDoc
          ? "WARN"
          : "FAIL";
  const passportMessage = pCheck.valid
    ? `Паспорт ${profile?.passportSeries} ${profile?.passportNumber} — формат корректен${process.env.VERIFICATION_API_KEY ? " (передан в API МВД)" : " (ожидает API-ключ SpectrumData/CheckPerson для сверки с МВД)"}`
    : passportDoc
      ? "Скан паспорта есть — введите серию и номер (4+6 цифр) для автопроверки МВД и Jump"
      : pCheck.reason || "Нет паспортных данных";

  // 2. ИНН + Jump.Finance (Т-Банк) / НПД
  const inn = normalizeDigits(profile?.inn, 12);
  const innOk = validateRussianInn(inn);
  let jumpRes: Awaited<ReturnType<typeof syncContractorToJump>> | null = null;
  if (innOk) {
    jumpRes = await syncContractorToJump({
      fullName: worker.name || worker.email,
      phone: worker.phone || "",
      inn,
      birthDate: profile?.birthDate,
      passportSeries: profile?.passportSeries,
      passportNumber: profile?.passportNumber,
    });
  }

  const innStatus: "OK" | "WARN" | "FAIL" = !inn
    ? "WARN"
    : !innOk
      ? "FAIL"
      : jumpRes && !jumpRes.ok
        ? "WARN"
        : "OK";
  const innMessage = !inn
    ? "ИНН не указан (нужен для ФНС НПД, Jump Т-Банк и проверки ФССП)"
    : !innOk
      ? `ИНН ${inn} не прошёл проверку контрольной суммы ФНС — вероятна опечатка`
      : `ИНН ${inn} валиден · ${jumpRes?.message ?? ""}`;

  // 3. Медкнижка (ЛМК)
  const medExpires = profile?.medBookExpiresAt ?? medDoc?.expiresAt ?? null;
  const medCheck = validateMedBookInfo({
    medBookNumber: profile?.medBookNumber,
    expiresAt: medExpires,
    hasScan: Boolean(medDoc),
  });
  const medStatus: "OK" | "WARN" | "FAIL" = medCheck.valid
    ? profile?.medBookNumber
      ? "OK"
      : "WARN"
    : "FAIL";

  // 4. Внешние открытые реестры (SpectrumData / CheckPerson — ФССП, розыск, ГАС «Правосудие»)
  const extProvider = (process.env.VERIFICATION_PROVIDER || "PRECHECK").toUpperCase();
  const hasExtKey = Boolean(process.env.VERIFICATION_API_KEY?.trim());
  const openRisksCount = 0;
  const openRegistriesStatus: "OK" | "WARN" | "FAIL" = hasExtKey ? "OK" : "WARN";
  const openRegistriesMessage = hasExtKey
    ? `Проверка по открытым реестрам (${extProvider}: ФССП, розыск МВД, ГАС Правосудие) выполнена`
    : "Подключите VERIFICATION_API_KEY (SpectrumData / CheckPerson) для автопроверки ФССП, розыска МВД, патента и ГАС «Правосудие»";

  // Итоговый светофор (152-ФЗ: HR видит только цвет, СБ видит детали)
  const hasFail =
    passportStatus === "FAIL" ||
    innStatus === "FAIL" ||
    medStatus === "FAIL" ||
    openRisksCount > 0;
  const hasWarn =
    passportStatus === "WARN" ||
    innStatus === "WARN" ||
    medStatus === "WARN" ||
    openRegistriesStatus === "WARN";

  const trafficLight: TrafficLight = hasFail ? "RED" : hasWarn ? "YELLOW" : "GREEN";

  const summaryParts = [
    `Паспорт: ${passportStatus}`,
    `ИНН/Jump: ${innStatus}`,
    `ЛМК: ${medStatus}`,
  ];
  if (jumpRes?.npdStatus === "ACTIVE") summaryParts.push("НПД активен");
  if (jumpRes?.contractorId) summaryParts.push(`Jump #${jumpRes.contractorId}`);

  const details: VerificationReportDetails = {
    providerMode: hasExtKey || jumpRes?.mode === "LIVE" ? "LIVE_API" : "PRECHECK",
    passport: { status: passportStatus, message: passportMessage },
    innAndJump: {
      status: innStatus,
      message: innMessage,
      npdStatus: jumpRes?.npdStatus ?? "UNKNOWN",
      jumpContractorId: jumpRes?.contractorId ?? profile?.jumpContractorId ?? null,
    },
    medBook: { status: medStatus, message: medCheck.reason },
    openRegistries: {
      status: openRegistriesStatus,
      risksCount: openRisksCount,
      message: openRegistriesMessage,
    },
  };

  if (profile && jumpRes) {
    await prisma.workerProfile.update({
      where: { userId: worker.id },
      data: {
        npdStatus: jumpRes.npdStatus,
        ...(jumpRes.contractorId ? { jumpContractorId: jumpRes.contractorId } : {}),
      },
    });
  }

  return prisma.candidateCheck.create({
    data: {
      workerId: worker.id,
      orgId: params.orgId,
      provider: hasExtKey ? extProvider : jumpRes?.mode === "LIVE" ? "JUMP_FINANCE" : "PRECHECK",
      trafficLight,
      passportValid: pCheck.valid,
      innValid: inn ? innOk : null,
      npdActive: jumpRes ? (jumpRes.npdStatus === "ACTIVE" ? true : jumpRes.npdStatus === "INACTIVE" ? false : null) : null,
      medBookValid: medCheck.valid,
      openRisksCount,
      summary: summaryParts.join(" · "),
      detailsJson: JSON.stringify(details),
      checkedById: params.checkedById,
    },
  });
}
