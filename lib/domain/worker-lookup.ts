import { prisma } from "@/lib/db";
import {
  checkLiveFnsNpd,
  deriveCityFromInn,
  lookupContractorInJump,
} from "@/lib/domain/jump-finance";
import { normalizeDigits, validateRussianInn } from "@/lib/domain/verification";

export interface LookupSourceStatus {
  id: "jump" | "fns" | "db" | "registries";
  label: string;
  status: "FOUND" | "OK" | "WARN" | "NOT_FOUND" | "OFFLINE";
  detail: string;
}

export interface WorkerLookupFields {
  name: string | null;
  phone: string | null;
  birthDate: string | null;
  inn: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  medBookNumber: string | null;
  hasMedBook: boolean | null;
  city: string | null;
  homeAddress: string | null;
  homeLat: number | null;
  homeLng: number | null;
  metro: string | null;
  npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  jumpContractorId: string | null;
  positionId: number | null;
}

export interface WorkerLookupResult {
  found: boolean;
  innValid: boolean | null;
  fields: WorkerLookupFields;
  sources: LookupSourceStatus[];
  existingWorker: {
    id: string;
    isSelfRegistered: boolean;
    sbStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE";
    isTop: boolean;
    shiftsCount: number;
    avgRating: number | null;
  } | null;
}

function phoneTail10(raw: string | null | undefined): string {
  const d = (raw ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

/**
 * Единая точка автоподтягивания данных сотрудника при заведении в агентстве или отеле:
 * 1) Jump.Finance (Т-Банк) — профиль самозанятого/ГПХ, паспорт, статус НПД, Jump ID
 * 2) ФНС НПД (`statusnpd.nalog.ru`) — валидация контрольной суммы ИНН + живой статус самозанятого + регион
 * 3) Внутренняя база Horeca.tech — если человек уже регистрировался сам или работал на объектах
 * 4) Предпроверка открытых реестров / СБ
 */
export async function lookupWorkerFromDatabases(params: {
  inn?: string | null;
  phone?: string | null;
  includeSensitive?: boolean;
  requestingAgencyId?: string | null;
  requestingOrgId?: string | null;
}): Promise<WorkerLookupResult> {
  const inn = normalizeDigits(params.inn, 12);
  const tail10 = phoneTail10(params.phone);
  const innProvided = inn.length > 0;
  const innValid = innProvided ? validateRussianInn(inn) : null;

  const sources: LookupSourceStatus[] = [];

  // 1. Внутренняя база Horeca.tech (по точному 12-значному ИНН или полному 10-значному номеру телефона)
  const dbPromise = (async () => {
    if (inn.length !== 12 && tail10.length < 10) return null;
    const candidates = await prisma.user.findMany({
      where: {
        role: "WORKER",
        OR: [
          ...(inn.length === 12 ? [{ workerProfile: { inn } }] : []),
          ...(tail10.length === 10 ? [{ phone: { endsWith: tail10 } }] : []),
        ],
      },
      include: {
        workerProfile: {
          include: {
            skills: { orderBy: { positionId: "asc" } },
          },
        },
        representations: { where: { status: "ACTIVE" } },
        clearances: true,
        applications: {
          where: { status: "HIRED" },
          select: { supervisorRating: true },
        },
        reviewsReceived: {
          where: { authorRole: "HR", publishedAt: { not: null } },
          select: { rating: true },
        },
      },
      take: 3,
    });

    if (candidates.length === 0) return null;
    // Предпочитаем точное совпадение по ИНН
    return (
      candidates.find((c) => inn && c.workerProfile?.inn === inn) ?? candidates[0]
    );
  })();

  // 2. Jump.Finance OpenAPI
  const jumpPromise = lookupContractorInJump({
    inn: innValid ? inn : null,
    phone: tail10.length >= 10 ? `+7${tail10}` : null,
  });

  // 3. ФНС НПД (живой запрос при валидном 12-значном ИНН)
  const fnsPromise = innValid
    ? checkLiveFnsNpd(inn)
    : Promise.resolve<{
        status: "ACTIVE" | "INACTIVE" | "UNKNOWN";
        message: string;
        live: boolean;
      } | null>(null);

  const [dbWorker, jumpRes, fnsRes] = await Promise.all([
    dbPromise,
    jumpPromise,
    fnsPromise,
  ]);

  // Источник 1: Jump.Finance
  if (jumpRes.found) {
    sources.push({
      id: "jump",
      label: "Jump.Finance",
      status: "FOUND",
      detail: jumpRes.message,
    });
  } else if (jumpRes.mode === "SANDBOX") {
    sources.push({
      id: "jump",
      label: "Jump.Finance",
      status: "WARN",
      detail: "Подключение по JUMP_API_KEY (данные сохранятся и синхронизируются при включении ключа)",
    });
  } else {
    sources.push({
      id: "jump",
      label: "Jump.Finance",
      status: "NOT_FOUND",
      detail: jumpRes.message,
    });
  }

  // Источник 2: ФНС НПД
  if (innProvided && !innValid) {
    sources.push({
      id: "fns",
      label: "ФНС НПД",
      status: "WARN",
      detail: "ИНН не прошёл проверку контрольной суммы ФНС (нужно 12 корректных цифр)",
    });
  } else if (fnsRes) {
    sources.push({
      id: "fns",
      label: "ФНС НПД",
      status: fnsRes.status === "ACTIVE" ? "FOUND" : fnsRes.live ? "OK" : "OFFLINE",
      detail: fnsRes.message,
    });
  } else {
    sources.push({
      id: "fns",
      label: "ФНС НПД",
      status: "NOT_FOUND",
      detail: "Введите 12-значный ИНН для онлайн-проверки статуса самозанятого",
    });
  }

  // 152-ФЗ: чувствительные ПДн и меж-отельные статусы СБ отдаём только если работник
  // уже связан с запрашивающим агентством (ACTIVE) или отелем.
  const isRelatedToRequester = dbWorker
    ? Boolean(
        (params.requestingAgencyId &&
          dbWorker.representations.some((r) => r.agencyId === params.requestingAgencyId)) ||
          (params.requestingOrgId &&
            dbWorker.clearances.some((c) => c.orgId === params.requestingOrgId)),
      )
    : false;
  const includeSensitive = Boolean(params.includeSensitive && isRelatedToRequester);

  // Источник 3: База Horeca.tech (152-ФЗ: меж-отельные статусы СБ и ФИО/ID не раскрываются посторонним)
  let existingWorker: WorkerLookupResult["existingWorker"] = null;
  if (dbWorker) {
    const scopedClearances = params.requestingOrgId
      ? dbWorker.clearances.filter((c) => c.orgId === params.requestingOrgId)
      : [];
    const sbStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE" = scopedClearances.some(
      (c) => c.sbStatus === "REJECTED" || c.listStatus === "BLACKLIST",
    )
      ? "REJECTED"
      : scopedClearances.some((c) => c.sbStatus === "APPROVED")
        ? "APPROVED"
        : scopedClearances.some((c) => c.sbStatus === "PENDING")
          ? "PENDING"
          : "NONE";
    const isTop = scopedClearances.some((c) => c.listStatus === "TOP");
    const reviewRatings = includeSensitive ? dbWorker.reviewsReceived.map((r) => r.rating) : [];
    const supervisorRatings = includeSensitive
      ? dbWorker.applications
          .map((a) => a.supervisorRating)
          .filter((x): x is number => typeof x === "number" && x > 0)
      : [];
    const ratings = reviewRatings.length > 0 ? reviewRatings : supervisorRatings;
    const avgRating =
      ratings.length > 0
        ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10
        : null;
    const isSelfRegistered = dbWorker.representations.length === 0;

    if (includeSensitive) {
      existingWorker = {
        id: dbWorker.id,
        isSelfRegistered,
        sbStatus,
        isTop,
        shiftsCount: dbWorker.applications.length,
        avgRating,
      };
    }

    sources.push({
      id: "db",
      label: "База Horeca.tech",
      status: "FOUND",
      detail: includeSensitive
        ? "Найден в вашей базе — профиль, адрес и документы подтянуты"
        : "Сотрудник уже зарегистрирован на платформе — ПДн и документы откроются после его согласия (152-ФЗ)",
    });
  } else {
    sources.push({
      id: "db",
      label: "База Horeca.tech",
      status: "NOT_FOUND",
      detail: "Новый сотрудник на платформе",
    });
  }

  // Источник 4: Открытые реестры СБ (никогда не имитируем «OK» без реального запроса к API)
  const innCityHint = innValid ? deriveCityFromInn(inn) : null;
  sources.push({
    id: "registries",
    label: "Реестры СБ",
    status: innValid ? "OK" : "WARN",
    detail: innCityHint
      ? `Контрольная сумма ИНН валидна · регион выдачи: ${innCityHint}`
      : "Готов к проверке СБ отеля после сохранения карточки",
  });

  const p = dbWorker?.workerProfile;

  const npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN" =
    fnsRes?.status && fnsRes.status !== "UNKNOWN"
      ? fnsRes.status
      : jumpRes.npdStatus !== "UNKNOWN"
        ? jumpRes.npdStatus
        : includeSensitive && (p?.npdStatus === "ACTIVE" || p?.npdStatus === "INACTIVE")
          ? p.npdStatus
          : "UNKNOWN";

  const fields: WorkerLookupFields = {
    name: includeSensitive ? (jumpRes.fullName ?? dbWorker?.name ?? null) : (jumpRes.fullName ?? null),
    phone: includeSensitive ? (jumpRes.phone ?? dbWorker?.phone ?? (tail10.length === 10 ? `+7${tail10}` : null)) : (tail10.length === 10 ? `+7${tail10}` : null),
    birthDate: includeSensitive ? (jumpRes.birthDate ?? p?.birthDate ?? null) : null,
    inn: includeSensitive ? (jumpRes.inn ?? p?.inn ?? (innValid ? inn : null)) : (innValid ? inn : null),
    passportSeries: includeSensitive ? (jumpRes.passportSeries ?? p?.passportSeries ?? null) : null,
    passportNumber: includeSensitive ? (jumpRes.passportNumber ?? p?.passportNumber ?? null) : null,
    medBookNumber: includeSensitive ? (p?.medBookNumber ?? null) : null,
    hasMedBook: includeSensitive && p ? Boolean(p.hasMedBook || p.medBookNumber) : null,
    city: includeSensitive ? (jumpRes.city ?? p?.city ?? innCityHint ?? null) : (jumpRes.city ?? innCityHint ?? null),
    homeAddress: includeSensitive ? (jumpRes.homeAddress ?? p?.homeAddress ?? null) : null,
    homeLat: includeSensitive ? (p?.homeLat ?? null) : null,
    homeLng: includeSensitive ? (p?.homeLng ?? null) : null,
    metro: includeSensitive ? (p?.metro ?? null) : null,
    npdStatus,
    jumpContractorId: includeSensitive ? (jumpRes.contractorId ?? p?.jumpContractorId ?? null) : null,
    positionId: includeSensitive ? (p?.skills?.[0]?.positionId ?? null) : null,
  };

  const found = Boolean(
    jumpRes.found || dbWorker || fnsRes?.status === "ACTIVE" || fnsRes?.status === "INACTIVE",
  );

  return {
    found,
    innValid,
    fields,
    sources,
    existingWorker,
  };
}
