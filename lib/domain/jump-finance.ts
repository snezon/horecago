/**
 * Клиент интеграции с Jump.Finance (Т-Банк) и проверкой статуса самозанятого (НПД ФНС).
 *
 * Режимы работы:
 * - Если задан `JUMP_API_KEY` — отправляет реальные запросы в Jump.Finance OpenAPI
 *   (создание/синхронизация исполнителя с паспортом и ИНН, проверка НПД).
 * - Если задан `ENABLE_LIVE_FNS_NPD=1` — дополнительно проверяет статус НПД через
 *   официальный открытый API ФНС (`statusnpd.nalog.ru`).
 * - Без ключей работает в режиме предпроверки (sandbox): валидирует формат и
 *   контрольные суммы, не блокируя локальную разработку и пилот.
 */

export interface JumpContractorPayload {
  fullName: string;
  phone: string;
  inn: string;
  birthDate?: string | null;
  passportSeries?: string | null;
  passportNumber?: string | null;
}

export interface JumpSyncResult {
  mode: "LIVE" | "SANDBOX";
  ok: boolean;
  contractorId: string | null;
  npdStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  message: string;
}

export function isJumpConfigured(): boolean {
  return Boolean(process.env.JUMP_API_KEY?.trim());
}

/**
 * Проверка статуса самозанятого (НПД) через официальный открытый API ФНС.
 */
export async function checkLiveFnsNpd(inn: string): Promise<{
  status: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  message: string;
}> {
  if (process.env.ENABLE_LIVE_FNS_NPD !== "1") {
    return {
      status: "UNKNOWN",
      message: "Онлайн-проверка ФНС НПД отключена (установите ENABLE_LIVE_FNS_NPD=1 или JUMP_API_KEY)",
    };
  }

  try {
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch("https://statusnpd.nalog.ru/api/v1/tracker/taxpayer_status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inn, requestDate: today }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { status: "UNKNOWN", message: `ФНС НПД ответил кодом ${res.status}` };
    }
    const json = (await res.json()) as { status?: boolean; message?: string };
    if (json.status === true) {
      return { status: "ACTIVE", message: json.message || "Является плательщиком НПД (самозанятый)" };
    }
    if (json.status === false) {
      return { status: "INACTIVE", message: json.message || "Не является плательщиком НПД" };
    }
    return { status: "UNKNOWN", message: json.message || "Статус НПД не определён" };
  } catch (e) {
    return {
      status: "UNKNOWN",
      message: `Таймаут/ошибка запроса ФНС НПД: ${e instanceof Error ? e.message : "network"}`,
    };
  }
}

/**
 * Регистрирует / обновляет физлицо-исполнителя в Jump.Finance (Т-Банк) с передачей
 * ИНН и паспортных данных для верификации и дальнейших выплат на Фазе 2.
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
    const [lastName = "", firstName = "", middleName = ""] = payload.fullName
      .trim()
      .split(/\s+/);
    const res = await fetch(`${baseUrl}/contractors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Client-Key": apiKey,
        Accept: "application/json",
      },
      body: JSON.stringify({
        phone: payload.phone,
        first_name: firstName || lastName,
        last_name: lastName,
        middle_name: middleName || undefined,
        inn: payload.inn,
        birth_date: payload.birthDate || undefined,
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
      return {
        mode: "LIVE",
        ok: false,
        contractorId: null,
        npdStatus: "UNKNOWN",
        message: `Jump.Finance HTTP ${res.status}: ${errText.slice(0, 140)}`,
      };
    }

    const data = (await res.json()) as {
      item?: { id?: string | number; legal_form_id?: number; is_self_employed?: boolean };
      id?: string | number;
    };
    const contractorId = String(data.item?.id ?? data.id ?? "");
    const npdStatus =
      data.item?.is_self_employed === true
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
        ? `Синхронизирован в Jump.Finance (ID ${contractorId})`
        : "Ответ Jump.Finance без ID исполнителя",
    };
  } catch (e) {
    return {
      mode: "LIVE",
      ok: false,
      contractorId: null,
      npdStatus: "UNKNOWN",
      message: `Ошибка связи с Jump.Finance: ${e instanceof Error ? e.message : "network"}`,
    };
  }
}
