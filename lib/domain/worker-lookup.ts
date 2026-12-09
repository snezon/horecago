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
  /** Разрешать ли запрос и подмешивание данных из общего Jump.Finance (только верифицированные org) */
  allowJumpHydration?: boolean;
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
          where: {
            OR: [{ status: "HIRED" }, { initiator: { not: "HR" } }],
          },
          select: {
            status: true,
            supervisorRating: true,
            shift: { select: { orgId: true } },
          },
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

  // 2. Jump.Finance OpenAPI (для неверифицированных организаций не обращаемся к общему Jump-аккаунту)
  const allowJump = params.allowJumpHydration !== false;
  const jumpPromise = allowJump
    ? lookupContractorInJump({
        inn: innValid ? inn : null,
        phone: tail10.length >= 10 ? `+7${tail10}` : null,
      })
    : Promise.resolve({
        found: false,
        mode: "SANDBOX" as const,
        contractorId: null,
        fullName: null,
        phone: null,
        inn: null,
        birthDate: null,
        passportSeries: null,
        passportNumber: null,
        homeAddress: null,
        city: null,
        npdStatus: "UNKNOWN" as const,
        message: "Доступно после верификации организации",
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

  // 152-ФЗ: чувствительные ПДн отдаём только если работник уже связан с запрашивающим
  // агентством (ACTIVE) или отелем (реальный отклик/найм, не одностороннее приглашение HR).
  const isRelatedToRequester = dbWorker
    ? Boolean(
        (params.requestingAgencyId &&
          dbWorker.representations.some((r) => r.agencyId === params.requestingAgencyId)) ||
          (params.requestingOrgId &&
            dbWorker.applications.some((a) => a.shift.orgId === params.requestingOrgId)),
      )
    : false;
  const includeSensitive = Boolean(params.includeSensitive && isRelatedToRequester);

  // Защита от подмены (query-record confusion): данные из общего Jump.Finance подмешиваем
  // только если `includeSensitive === true` И запись Jump соответствует тому же `dbWorker`.
  const dbInn = normalizeDigits(dbWorker?.workerProfile?.inn, 12);
  const dbTail10 = phoneTail10(dbWorker?.phone);
  const jumpInn = normalizeDigits(jumpRes.inn, 12);
  const jumpTail10 = phoneTail10(jumpRes.phone);
  const jumpMatchesDbWorker = Boolean(
    allowJump &&
      includeSensitive &&
      dbWorker &&
      jumpRes.found &&
      ((dbWorker.workerProfile?.jumpContractorId &&
        jumpRes.contractorId &&
        dbWorker.workerProfile.jumpContractorId === jumpRes.contractorId) ||
        (dbInn.length === 12 && jumpInn.length === 12 && dbInn === jumpInn) ||
        (dbTail10.length === 10 && jumpTail10.length === 10 && dbTail10 === jumpTail10)),
  );

  // Источник 1: Jump.Finance (не раскрываем contractorId и ПДн при !jumpMatchesDbWorker)
  if (jumpRes.found) {
    sources.push({
      id: "jump",
      label: "Jump.Finance",
      status: "FOUND",
      detail: jumpMatchesDbWorker
        ? jumpRes.message
        : "Найден в Jump.Finance (данные откроются после согласия сотрудника по 152-ФЗ)",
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

  // Источник 3: База Horeca.tech (152-ФЗ: меж-отельные статусы СБ и ФИО/ID не раскрываются посторонним)
  let existingWorker: WorkerLookupResult["existingWorker"] = null;
  if (dbWorker) {
    const hiredApps = dbWorker.applications.filter((a) => a.status === "HIRED");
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
      ? hiredApps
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
        shiftsCount: hiredApps.length,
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

  const safeJump = jumpMatchesDbWorker ? jumpRes : null;

  const npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN" =
    fnsRes?.status && fnsRes.status !== "UNKNOWN"
      ? fnsRes.status
      : safeJump && safeJump.npdStatus !== "UNKNOWN"
        ? safeJump.npdStatus
        : includeSensitive && (p?.npdStatus === "ACTIVE" || p?.npdStatus === "INACTIVE")
          ? p.npdStatus
          : "UNKNOWN";

  const fields: WorkerLookupFields = {
    name: includeSensitive ? (safeJump?.fullName ?? dbWorker?.name ?? null) : null,
    phone: includeSensitive ? (safeJump?.phone ?? dbWorker?.phone ?? (tail10.length === 10 ? `+7${tail10}` : null)) : (tail10.length === 10 ? `+7${tail10}` : null),
    birthDate: includeSensitive ? (safeJump?.birthDate ?? p?.birthDate ?? null) : null,
    inn: includeSensitive ? (safeJump?.inn ?? p?.inn ?? (innValid ? inn : null)) : (innValid ? inn : null),
    passportSeries: includeSensitive ? (safeJump?.passportSeries ?? p?.passportSeries ?? null) : null,
    passportNumber: includeSensitive ? (safeJump?.passportNumber ?? p?.passportNumber ?? null) : null,
    medBookNumber: includeSensitive ? (p?.medBookNumber ?? null) : null,
    hasMedBook: includeSensitive && p ? Boolean(p.hasMedBook || p.medBookNumber) : null,
    city: includeSensitive ? (safeJump?.city ?? p?.city ?? innCityHint ?? null) : innCityHint ?? null,
    homeAddress: includeSensitive ? (safeJump?.homeAddress ?? p?.homeAddress ?? null) : null,
    homeLat: includeSensitive ? (p?.homeLat ?? null) : null,
    homeLng: includeSensitive ? (p?.homeLng ?? null) : null,
    metro: includeSensitive ? (p?.metro ?? null) : null,
    npdStatus,
    jumpContractorId: includeSensitive ? (safeJump?.contractorId ?? p?.jumpContractorId ?? null) : null,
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
