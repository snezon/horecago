/**
 * Клиент интеграции с Jump.Finance (Т-Банк) и проверкой статуса самозанятого (НПД ФНС).
 *
 * Режимы работы:
 * - Если задан `JUMP_API_KEY` — отправляет реальные запросы в Jump.Finance OpenAPI
 *   (поиск/подтягивание исполнителя по ИНН или телефону, создание/синхронизация с
 *   паспортом и ИНН, проверка НПД).
 * - Официальный открытый API ФНС (`statusnpd.nalog.ru`) работает онлайн по умолчанию
 *   (можно выключить через `ENABLE_LIVE_FNS_NPD=0`) и не требует ключа.
 * - Без `JUMP_API_KEY` не падает: возвращает понятный статус подключения и позволяет
 *   подтягивать данные из ФНС НПД и базы Horeca.tech.
 */

export interface JumpContractorPayload {
  fullName: string;
  phone: string;
  inn: string;
  taxStatus?: "NPD" | "IP_NPD" | "IP" | null;
  birthDate?: string | null;
  passportSeries?: string | null;
  passportNumber?: string | null;
  homeAddress?: string | null;
}

export interface JumpSyncResult {
  mode: "LIVE" | "SANDBOX";
  ok: boolean;
  contractorId: string | null;
  npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  message: string;
}

export interface JumpLookupResult {
  mode: "LIVE" | "SANDBOX";
  found: boolean;
  contractorId: string | null;
  fullName: string | null;
  phone: string | null;
  inn: string | null;
  birthDate: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  homeAddress: string | null;
  city: string | null;
  npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  message: string;
}

export function isJumpConfigured(): boolean {
  return Boolean(process.env.JUMP_API_KEY?.trim());
}

/**
 * Справочник регионов РФ по первым 2 цифрам ИНН физлица (подсказка города/региона).
 */
const INN_REGION_CITY: Record<string, string> = {
  "77": "Москва",
  "97": "Москва",
  "99": "Москва",
  "50": "Московская область",
  "78": "Санкт-Петербург",
  "98": "Санкт-Петербург",
  "47": "Ленинградская область",
  "23": "Краснодар",
  "93": "Сочи",
  "16": "Казань",
  "66": "Екатеринбург",
  "54": "Новосибирск",
  "52": "Нижний Новгород",
  "63": "Самара",
  "61": "Ростов-на-Дону",
  "02": "Уфа",
  "36": "Воронеж",
  "59": "Пермь",
  "34": "Волгоград",
  "24": "Красноярск",
  "74": "Челябинск",
  "72": "Тюмень",
  "39": "Калининград",
  "76": "Ярославль",
  "31": "Белгород",
  "26": "Ставрополь",
  "91": "Симферополь",
  "92": "Севастополь",
};

export function deriveCityFromInn(inn: string | null | undefined): string | null {
  const digits = (inn ?? "").replace(/\D/g, "");
  if (digits.length < 2) return null;
  return INN_REGION_CITY[digits.slice(0, 2)] ?? null;
}

/**
 * Проверка статуса самозанятого (НПД) через официальный открытый API ФНС.
 */
export async function checkLiveFnsNpd(inn: string): Promise<{
  status: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  message: string;
  live: boolean;
}> {
  if (process.env.ENABLE_LIVE_FNS_NPD === "0") {
    return {
      status: "UNKNOWN",
      message: "Онлайн-проверка ФНС НПД отключена (ENABLE_LIVE_FNS_NPD=0)",
      live: false,
    };
  }

  try {
    // Дата запроса к ФНС НПД должна соответствовать московскому дню (UTC+3)
    const msk = new Date(Date.now() + 3 * 3_600_000);
    const today = msk.toISOString().slice(0, 10);
    const res = await fetch("https://statusnpd.nalog.ru/api/v1/tracker/taxpayer_status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inn, requestDate: today }),
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) {
      console.warn("[jump-finance] FNS NPD non-2xx", { status: res.status });
      return { status: "UNKNOWN", message: `ФНС НПД ответил кодом ${res.status}`, live: false };
    }
    const json = (await res.json()) as { status?: boolean; message?: string };
    if (json.status === true) {
      return {
        status: "ACTIVE",
        message: json.message || "Подтверждённый самозанятый (НПД активен)",
        live: true,
      };
    }
    if (json.status === false) {
      return {
        status: "INACTIVE",
        message: json.message || "Не является плательщиком НПД",
        live: true,
      };
    }
    return { status: "UNKNOWN", message: json.message || "Статус НПД не определён", live: true };
  } catch (e) {
    return {
      status: "UNKNOWN",
      message: `ФНС НПД временно недоступен (${e instanceof Error ? e.message : "сеть"})`,
      live: false,
    };
  }
}

let cachedJumpAgentId: number | null = null;

/**
 * Получает ID юрлица (`agent_id`) из Jump.Finance OpenAPI (с кешем в памяти)
 * или из переменной окружения `JUMP_AGENT_ID`.
 */
async function resolveJumpAgentId(baseUrl: string, apiKey: string): Promise<number | null> {
  const fromEnv = Number(process.env.JUMP_AGENT_ID ?? 0);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  if (cachedJumpAgentId !== null) return cachedJumpAgentId;

  try {
    const res = await fetch(`${baseUrl}/agents`, {
      method: "GET",
      headers: {
        "Client-Key": apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: Array<{ id?: number | string }> };
    const firstId = Number(data.items?.[0]?.id ?? 0);
    if (Number.isInteger(firstId) && firstId > 0) {
      cachedJumpAgentId = firstId;
      return firstId;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Поиск и подтягивание данных исполнителя из Jump.Finance OpenAPI по ИНН или телефону.
 */
export async function lookupContractorInJump(params: {
  inn?: string | null;
  phone?: string | null;
}): Promise<JumpLookupResult> {
  const apiKey = process.env.JUMP_API_KEY?.trim();
  const baseUrl = (process.env.JUMP_API_URL || "https://api.jump.finance/services/openapi").replace(
    /\/+$/,
    "",
  );
  const inn = (params.inn ?? "").replace(/\D/g, "");
  const phoneDigits = (params.phone ?? "").replace(/\D/g, "");

  if (!apiKey) {
    return {
      mode: "SANDBOX",
      found: false,
      contractorId: null,
      fullName: null,
      phone: null,
      inn: null,
      birthDate: null,
      passportSeries: null,
      passportNumber: null,
      homeAddress: null,
      city: null,
      npdStatus: "UNKNOWN",
      message: "Jump.Finance готов к подключению — укажите JUMP_API_KEY в .env для автоподтягивания из кабинета Jump",
    };
  }

  const attempts: Array<URLSearchParams> = [];
  if (inn.length === 12) {
    const q = new URLSearchParams();
    q.set("inn", inn);
    attempts.push(q);
  }
  if (phoneDigits.length >= 10) {
    const q = new URLSearchParams();
    q.set("phone", `+7${phoneDigits.slice(-10)}`);
    attempts.push(q);
  }

  if (attempts.length === 0) {
    return {
      mode: "LIVE",
      found: false,
      contractorId: null,
      fullName: null,
      phone: null,
      inn: null,
      birthDate: null,
      passportSeries: null,
      passportNumber: null,
      homeAddress: null,
      city: null,
      npdStatus: "UNKNOWN",
      message: "Укажите ИНН (12 цифр) или телефон для поиска в Jump.Finance",
    };
  }

  type JumpContractorItem = {
    id?: string | number;
    first_name?: string;
    last_name?: string;
    middle_name?: string;
    phone?: string;
    inn?: string;
    birth_date?: string;
    legal_form_id?: number;
    is_self_employed?: boolean;
    address?: string;
    registration_address?: string;
    city?: string;
    passport?: { series?: string; number?: string };
  };

  try {
    let item: JumpContractorItem | undefined;
    let lastHttpErr: string | null = null;

    for (const query of attempts) {
      const res = await fetch(`${baseUrl}/contractors?${query.toString()}`, {
        method: "GET",
        headers: {
          "Client-Key": apiKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(7000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        console.error("[jump-finance] lookup HTTP error", {
          status: res.status,
          body: errText.slice(0, 200),
        });
        lastHttpErr = `Сервис Jump.Finance временно недоступен (код ${res.status})`;
        continue;
      }

      const data = (await res.json()) as {
        items?: JumpContractorItem[];
        item?: JumpContractorItem;
      };
      const foundItem = data.items?.[0] ?? data.item;
      if (foundItem?.id) {
        // FIN-5: при fallback-поиске по телефону проверяем совпадение ИНН,
        // чтобы не привязать чужого контрагента со старым номером телефона
        const foundInn = (foundItem.inn ?? "").replace(/\D/g, "");
        if (inn.length === 12 && foundInn && foundInn !== inn) {
          continue;
        }
        item = foundItem;
        break;
      }
    }

    if (!item || !item.id) {
      return {
        mode: "LIVE",
        found: false,
        contractorId: null,
        fullName: null,
        phone: null,
        inn: null,
        birthDate: null,
        passportSeries: null,
        passportNumber: null,
        homeAddress: null,
        city: null,
        npdStatus: "UNKNOWN",
        message:
          lastHttpErr ??
          "Jump.Finance подключён — исполнитель не найден в вашем кабинете (будет создан автоматически при сохранении)",
      };
    }

    const fullName = [item.last_name, item.first_name, item.middle_name]
      .filter(Boolean)
      .join(" ")
      .trim();

    const npdStatus =
      item.is_self_employed === true || item.legal_form_id === 2
        ? "ACTIVE"
        : item.is_self_employed === false
          ? "INACTIVE"
          : "UNKNOWN";

    return {
      mode: "LIVE",
      found: true,
      contractorId: String(item.id),
      fullName: fullName || null,
      phone: item.phone || null,
      inn: item.inn || null,
      birthDate: item.birth_date ? String(item.birth_date).slice(0, 10) : null,
      passportSeries: item.passport?.series ? String(item.passport.series).replace(/\D/g, "").slice(0, 4) : null,
      passportNumber: item.passport?.number ? String(item.passport.number).replace(/\D/g, "").slice(0, 6) : null,
      homeAddress: item.registration_address || item.address || null,
      city: item.city || null,
      npdStatus,
      message: `Найден в Jump.Finance (ID #${item.id})`,
    };
  } catch (e) {
    console.error("[jump-finance] lookup network error", {
      error: e instanceof Error ? e.message : String(e),
    });
    return {
      mode: "LIVE",
      found: false,
      contractorId: null,
      fullName: null,
      phone: null,
      inn: null,
      birthDate: null,
      passportSeries: null,
      passportNumber: null,
      homeAddress: null,
      city: null,
      npdStatus: "UNKNOWN",
      message: "Ошибка связи с Jump.Finance, попробуйте позже",
    };
  }
}

/**
 * Регистрирует / обновляет физлицо-исполнителя в Jump.Finance (Т-Банк) с передачей
 * ИНН и паспортных данных для верификации и дальнейших выплат.
 */
export async function syncContractorToJump(
  payload: JumpContractorPayload,
): Promise<JumpSyncResult> {
  const apiKey = process.env.JUMP_API_KEY?.trim();
  const baseUrl = (process.env.JUMP_API_URL || "https://api.jump.finance/services/openapi").replace(
    /\/+$/,
    "",
  );

  if (!apiKey) {
    const fns = await checkLiveFnsNpd(payload.inn);
    return {
      mode: "SANDBOX",
      ok: true,
      contractorId: null,
      npdStatus: fns.status,
      message:
        fns.status !== "UNKNOWN"
          ? `Jump (тест) · ФНС НПД: ${fns.message}`
          : "Jump.Finance готов к подключению (добавьте JUMP_API_KEY в .env — данные паспорта и ИНН уже собраны)",
    };
  }

  try {
    // Проверяем, нет ли исполнителя уже в Jump.Finance, и параллельно уточняем НПД и agent_id
    const [existing, fns, agentId] = await Promise.all([
      lookupContractorInJump({ inn: payload.inn, phone: payload.phone }),
      checkLiveFnsNpd(payload.inn),
      resolveJumpAgentId(baseUrl, apiKey),
    ]);

    const existingInn = (existing.inn ?? "").replace(/\D/g, "");
    const payloadInn = payload.inn.replace(/\D/g, "");
    if (existing.found && existing.contractorId && (!existingInn || existingInn === payloadInn)) {
      return {
        mode: "LIVE",
        ok: true,
        contractorId: existing.contractorId,
        npdStatus: fns.status !== "UNKNOWN" ? fns.status : existing.npdStatus,
        message: `Синхронизирован с Jump.Finance (ID #${existing.contractorId})`,
      };
    }

    const parts = payload.fullName.trim().split(/\s+/).filter(Boolean);
    const lastName = parts[0] || "Исполнитель";
    const firstName = parts[1] || parts[0] || "Сотрудник";
    const middleName = parts[2] || undefined;
    const phoneDigits = payload.phone.replace(/\D/g, "");
    const formattedPhone =
      phoneDigits.length >= 10 ? `+7${phoneDigits.slice(-10)}` : payload.phone;

    // Jump.Finance legal_form_id: 1 = Физлицо (ГПХ), 2 = Самозанятый (НПД), 3 = ИП
    const legalFormId =
      payload.taxStatus === "IP"
        ? 3
        : payload.taxStatus === "IP_NPD"
          ? fns.status === "INACTIVE"
            ? 3
            : 2
          : fns.status === "INACTIVE"
            ? 1
            : 2;

    const res = await fetch(`${baseUrl}/contractors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Client-Key": apiKey,
        Accept: "application/json",
      },
      body: JSON.stringify({
        phone: formattedPhone,
        first_name: firstName,
        last_name: lastName,
        middle_name: middleName,
        inn: payload.inn,
        legal_form_id: legalFormId,
        ...(agentId ? { agent_id: agentId } : {}),
        birth_date: payload.birthDate || undefined,
        registration_address: payload.homeAddress || undefined,
        passport:
          payload.passportSeries && payload.passportNumber
            ? {
                series: payload.passportSeries,
                number: payload.passportNumber,
              }
            : undefined,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.error("[jump-finance] sync HTTP error", {
        status: res.status,
        body: errText.slice(0, 200),
      });
      return {
        mode: "LIVE",
        ok: false,
        contractorId: null,
        npdStatus: fns.status,
        message: `Ошибка синхронизации с Jump.Finance (код ${res.status})`,
      };
    }

    const data = (await res.json()) as {
      item?: { id?: string | number; legal_form_id?: number; is_self_employed?: boolean };
      id?: string | number;
    };
    const contractorId = String(data.item?.id ?? data.id ?? "");
    const npdStatus =
      fns.status !== "UNKNOWN"
        ? fns.status
        : data.item?.is_self_employed === true || data.item?.legal_form_id === 2
          ? "ACTIVE"
          : data.item?.is_self_employed === false
            ? "INACTIVE"
            : "UNKNOWN";

    return {
      mode: "LIVE",
      ok: Boolean(contractorId),
      contractorId: contractorId || null,
      npdStatus,
      message: contractorId
        ? `Создан в Jump.Finance (ID #${contractorId})`
        : "Ответ Jump.Finance без ID исполнителя",
    };
  } catch (e) {
    console.error("[jump-finance] sync network error", {
      error: e instanceof Error ? e.message : String(e),
    });
    return {
      mode: "LIVE",
      ok: false,
      contractorId: null,
      npdStatus: "UNKNOWN",
      message: "Ошибка связи с Jump.Finance, попробуйте позже",
    };
  }
}
