import {
  parseRussianDocumentText,
  type ScanDocKind,
  type ScannedDocumentFields,
} from "@/lib/domain/document-ocr";
import { validateRussianInn } from "@/lib/domain/verification";

const YANDEX_OCR_URL = "https://ocr.api.cloud.yandex.net/ocr/v1/recognizeText";
const YANDEX_LLM_URL = "https://llm.api.cloud.yandex.net/foundationModels/v1/completion";

interface YandexOcrEntity {
  name?: string;
  text?: string;
}

interface YandexOcrResponse {
  result?: {
    textAnnotation?: {
      fullText?: string;
      entities?: YandexOcrEntity[];
    };
  };
}

function titleCaseRu(word: string): string {
  const clean = word.trim();
  if (!clean) return "";
  return clean
    .split("-")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ""))
    .join("-");
}

function isValidCalendarYmd(yyyy: number, mm: number, dd: number): boolean {
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  const d = new Date(Date.UTC(yyyy, mm - 1, dd));
  return d.getUTCFullYear() === yyyy && d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd;
}

function normalizeDateToIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    return isValidCalendarYmd(y, m, d) ? s : null;
  }
  const m = s.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/]((?:19|20)\d{2})/);
  if (!m) return null;
  const dd = m[1].padStart(2, "0");
  const mm = m[2].padStart(2, "0");
  const yyyy = m[3];
  if (!isValidCalendarYmd(Number(yyyy), Number(mm), Number(dd))) {
    return null;
  }
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Определяет реальный MIME для Yandex Vision OCR строго по magic bytes буфера.
 * HEIC/WEBP не поддерживаются Yandex Vision API напрямую и отклоняются до запроса.
 */
export function detectYandexMimeFromBuffer(buf: Buffer): "JPEG" | "PNG" | "PDF" | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "JPEG";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "PNG";
  if (buf.subarray(0, 5).toString("ascii") === "%PDF-") return "PDF";
  return null;
}

async function callYandexOcr(params: {
  apiKey: string;
  folderId: string;
  base64: string;
  mimeType: "JPEG" | "PNG" | "PDF";
  model: "passport" | "handwritten" | "page";
}): Promise<{ fullText: string; entities: YandexOcrEntity[] }> {
  const res = await fetch(YANDEX_OCR_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Api-Key ${params.apiKey}`,
      "x-folder-id": params.folderId,
    },
    body: JSON.stringify({
      mimeType: params.mimeType,
      languageCodes: ["ru", "en"],
      model: params.model,
      content: params.base64,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Yandex OCR ${res.status}: ${errBody.slice(0, 200)}`);
  }

  const data = (await res.json()) as YandexOcrResponse;
  return {
    fullText: data.result?.textAnnotation?.fullText ?? "",
    entities: data.result?.textAnnotation?.entities ?? [],
  };
}

async function extractFieldsWithYandexGpt(params: {
  apiKey: string;
  folderId: string;
  rawText: string;
  kind: ScanDocKind;
}): Promise<Partial<ScannedDocumentFields> | null> {
  if (params.rawText.trim().length < 10) return null;

  const systemPrompt =
    params.kind === "MED_BOOK"
      ? [
          "Ты извлекаешь данные из распознанного OCR-текста российской личной медицинской книжки (ЛМК / ЭЛМК).",
          "Верни ТОЛЬКО валидный JSON без markdown-обёрток и комментариев:",
          '{"fullName": string|null, "birthDate": "YYYY-MM-DD"|null, "medBookNumber": string|null, "medBookExpiresAt": "YYYY-MM-DD"|null}',
          "Правила:",
          "- fullName: Фамилия Имя Отчество в обычном регистре (например, Иванов Иван Иванович).",
          "- medBookNumber: только цифры номера бланка ЛМК/ЭЛМК (обычно 7–11 цифр).",
          "- medBookExpiresAt: дата окончания действия аттестации/допуска (если указана дата прохождения аттестации, но нет даты окончания, оставь последнюю актуальную дату из штампа аттестации).",
          "- Если поле не найдено — верни null. Не выдумывай данные.",
        ].join("\n")
      : [
          "Ты извлекаешь данные из распознанного OCR-текста российского паспорта (основной разворот или страница прописки).",
          "Верни ТОЛЬКО валидный JSON без markdown-обёрток и комментариев:",
          '{"fullName": string|null, "birthDate": "YYYY-MM-DD"|null, "passportSeries": "4 цифры"|null, "passportNumber": "6 цифр"|null, "homeAddress": string|null, "inn": "12 цифр"|null}',
          "Правила:",
          "- fullName: Фамилия Имя Отчество в обычном регистре (например, Петрова Анна Сергеевна).",
          "- passportSeries: ровно 4 цифры без пробелов.",
          "- passportNumber: ровно 6 цифр без пробелов.",
          "- homeAddress: адрес регистрации/прописки (только если это страница прописки/регистрации, иначе null).",
          "- Если поле не найдено — верни null. Не выдумывай данные.",
        ].join("\n");

  try {
    const res = await fetch(YANDEX_LLM_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Api-Key ${params.apiKey}`,
        "x-folder-id": params.folderId,
      },
      body: JSON.stringify({
        modelUri: `gpt://${params.folderId}/yandexgpt-lite/latest`,
        completionOptions: {
          stream: false,
          temperature: 0,
          maxTokens: "400",
        },
        messages: [
          { role: "system", text: systemPrompt },
          { role: "user", text: params.rawText.slice(0, 4000) },
        ],
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.warn("[yandex-ocr] YandexGPT non-2xx response", {
        status: res.status,
        body: errBody.slice(0, 200),
      });
      return null;
    }
    const data = (await res.json()) as {
      result?: { alternatives?: Array<{ message?: { text?: string } }> };
    };
    const raw = data.result?.alternatives?.[0]?.message?.text ?? "";
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    return JSON.parse(jsonMatch[0]) as Partial<ScannedDocumentFields>;
  } catch (err) {
    console.warn("[yandex-ocr] YandexGPT extraction failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Распознавание паспорта РФ и медкнижки (ЛМК) через российский контур Yandex Cloud (152-ФЗ):
 * - Паспорт: Yandex Vision OCR (`model: "passport"`) -> entities + MRZ/regex -> при необходимости YandexGPT Lite
 * - Медкнижка: Yandex Vision OCR (`model: "handwritten"`) -> YandexGPT Lite + regex-парсер
 */
export async function scanRussianDocumentWithYandex(params: {
  buffer: Buffer;
  fileType: string;
  fileName: string;
  kind: ScanDocKind;
  apiKey: string;
  folderId: string;
}): Promise<ScannedDocumentFields> {
  const mimeType = detectYandexMimeFromBuffer(params.buffer);
  if (!mimeType) {
    throw new Error("UNSUPPORTED_OCR_FORMAT");
  }
  const base64 = params.buffer.toString("base64");

  const ocrModel = params.kind === "MED_BOOK" ? "handwritten" : "passport";
  const { fullText, entities } = await callYandexOcr({
    apiKey: params.apiKey,
    folderId: params.folderId,
    base64,
    mimeType,
    model: ocrModel,
  });

  // 1) Извлекаем структурированные entities от шаблонной модели `passport`
  const ent = new Map<string, string>();
  for (const e of entities) {
    if (e.name && e.text?.trim()) {
      ent.set(e.name.toLowerCase(), e.text.trim());
    }
  }

  const entSurname = ent.get("surname");
  const entName = ent.get("name");
  const entMiddle = ent.get("middle_name");
  let fullName: string | null =
    entSurname && entName
      ? [entSurname, entName, entMiddle ?? ""]
          .filter(Boolean)
          .map(titleCaseRu)
          .join(" ")
      : null;

  let birthDate: string | null = normalizeDateToIso(ent.get("birth_date"));

  let passportSeries: string | null = null;
  let passportNumber: string | null = null;
  const rawSeries = (ent.get("series") ?? "").replace(/\D/g, "");
  const rawNumber = (ent.get("number") ?? "").replace(/\D/g, "");
  if (rawSeries.length === 4 && rawNumber.length === 6) {
    passportSeries = rawSeries;
    passportNumber = rawNumber;
  } else if (rawNumber.length === 10) {
    passportSeries = rawNumber.slice(0, 4);
    passportNumber = rawNumber.slice(4, 10);
  } else if (rawNumber.length === 6) {
    passportNumber = rawNumber;
  }

  // 2) Подстраховываемся MRZ + regex-парсером по fullText
  const regexParsed = parseRussianDocumentText(fullText, params.kind);
  if (!fullName && regexParsed.fullName) fullName = regexParsed.fullName;
  if (!birthDate && regexParsed.birthDate) birthDate = regexParsed.birthDate;
  if (!passportSeries && regexParsed.passportSeries) passportSeries = regexParsed.passportSeries;
  if (!passportNumber && regexParsed.passportNumber) passportNumber = regexParsed.passportNumber;

  let medBookNumber: string | null = regexParsed.medBookNumber;
  let medBookExpiresAt: string | null = regexParsed.medBookExpiresAt;
  let inn: string | null = regexParsed.inn;
  let homeAddress: string | null = regexParsed.homeAddress;

  // 3) YandexGPT Lite для:
  //    - всех медкнижек (сложные рукописные штампы/даты),
  //    - паспортов, если не хватило серии/номера/ФИО или это страница прописки
  const looksLikeRegistrationPage =
    params.kind !== "MED_BOOK" &&
    /(зарегистрирован|место жительства|уфмс|отделом|пропис)/i.test(fullText) &&
    !passportNumber;

  const needsLlm =
    params.kind === "MED_BOOK" ||
    looksLikeRegistrationPage ||
    !fullName ||
    !passportSeries ||
    !passportNumber;

  if (needsLlm && fullText.trim().length >= 10) {
    try {
      const gpt = await extractFieldsWithYandexGpt({
        apiKey: params.apiKey,
        folderId: params.folderId,
        rawText: fullText,
        kind: params.kind,
      });
      if (gpt && typeof gpt === "object") {
        // AI-3: безопасное приведение типов (LLM иногда возвращает числа без кавычек, например passportSeries: 4512)
        const asStr = (v: unknown): string =>
          typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

        const gptFullName = asStr(gpt.fullName).trim();
        if (!fullName && gptFullName) {
          fullName = gptFullName
            .split(/\s+/)
            .map(titleCaseRu)
            .join(" ");
        }
        const gptBirthDate = asStr(gpt.birthDate).trim();
        if (!birthDate && gptBirthDate) {
          birthDate = normalizeDateToIso(gptBirthDate);
        }
        const gptSeries = asStr(gpt.passportSeries).replace(/\D/g, "");
        const gptNumber = asStr(gpt.passportNumber).replace(/\D/g, "");
        if (!passportSeries && gptSeries.length === 4) passportSeries = gptSeries;
        if (!passportNumber && gptNumber.length === 6) passportNumber = gptNumber;

        if (params.kind === "MED_BOOK") {
          const gptLmk = asStr(gpt.medBookNumber).replace(/\D/g, "");
          if (gptLmk.length >= 6 && gptLmk.length <= 12) medBookNumber = gptLmk;
          const gptExp = normalizeDateToIso(asStr(gpt.medBookExpiresAt));
          if (gptExp) medBookExpiresAt = gptExp;
        }
        const gptHomeAddress = asStr(gpt.homeAddress).trim();
        if (!homeAddress && gptHomeAddress) {
          homeAddress = gptHomeAddress.slice(0, 200);
        }
        const gptInn = asStr(gpt.inn).replace(/\D/g, "");
        if (!inn && gptInn.length === 12 && validateRussianInn(gptInn)) {
          inn = gptInn;
        }
      }
    } catch (err) {
      console.error("[yandex-ocr] GPT post-processing failed (preserving Vision/MRZ result):", err);
    }
  }

  const detectedLabels: string[] = [];
  if (fullName) detectedLabels.push(`ФИО: ${fullName}`);
  if (passportSeries && passportNumber) {
    detectedLabels.push(`Паспорт: ${passportSeries} ${passportNumber}`);
  }
  if (birthDate) detectedLabels.push(`Дата рожд.: ${birthDate}`);
  if (medBookNumber) detectedLabels.push(`ЛМК № ${medBookNumber}`);
  if (medBookExpiresAt) detectedLabels.push(`ЛМК до ${medBookExpiresAt}`);
  if (inn) detectedLabels.push(`ИНН: ${inn}`);
  if (homeAddress) detectedLabels.push(`Адрес: ${homeAddress.slice(0, 45)}${homeAddress.length > 45 ? "…" : ""}`);

  const docType: ScannedDocumentFields["docType"] =
    params.kind === "MED_BOOK"
      ? "MED_BOOK"
      : params.kind === "PASSPORT" || Boolean(passportSeries && passportNumber)
        ? "PASSPORT"
        : regexParsed.docType;

  return {
    docType,
    fullName,
    birthDate,
    passportSeries,
    passportNumber,
    medBookNumber,
    medBookExpiresAt,
    inn,
    homeAddress,
    detectedLabels,
  };
}
