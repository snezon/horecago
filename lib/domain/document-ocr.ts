import { validateRussianInn } from "@/lib/domain/verification";

export type ScanDocKind = "PASSPORT" | "MED_BOOK" | "AUTO";

export interface ScannedDocumentFields {
  docType: "PASSPORT" | "MED_BOOK" | "UNKNOWN";
  fullName: string | null;
  birthDate: string | null; // YYYY-MM-DD
  passportSeries: string | null; // 4 digits
  passportNumber: string | null; // 6 digits
  medBookNumber: string | null;
  medBookExpiresAt: string | null; // YYYY-MM-DD
  inn: string | null;
  homeAddress: string | null;
  detectedLabels: string[];
}

/**
 * Таблица обратной транслитерации ICAO MRZ внутреннего паспорта РФ (Приказ МВД №851).
 */
const MRZ_TO_RU: Record<string, string> = {
  A: "А", B: "Б", V: "В", G: "Г", D: "Д", E: "Е", "2": "Ё", J: "Ж", Z: "З",
  I: "И", Q: "Й", K: "К", L: "Л", M: "М", N: "Н", O: "О", P: "П", R: "Р",
  S: "С", T: "Т", U: "У", F: "Ф", H: "Х", C: "Ц", "3": "Ч", "4": "Ш", W: "Щ",
  X: "Ъ", Y: "Ы", "9": "Ь", "6": "Э", "7": "Ю", "8": "Я",
};

function decodeRuMrzToken(token: string): string {
  const chars = token
    .toUpperCase()
    .split("")
    .map((ch) => MRZ_TO_RU[ch] ?? "");
  const word = chars.join("");
  if (!word) return "";
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function parseMrzFromText(rawText: string): {
  fullName: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  birthDate: string | null;
} {
  const lines = rawText
    .replace(/[«»]/g, "<")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, "").toUpperCase())
    .filter((l) => l.length >= 25);

  let fullName: string | null = null;
  let passportSeries: string | null = null;
  let passportNumber: string | null = null;
  let birthDate: string | null = null;

  // Строка 1 MRZ внутреннего паспорта РФ: PNRUSFAMILIYA<<IMYA<OTCHESTVO<<<<<
  const line1 = lines.find((l) => /^P[N<]?RUS[A-Z0-9<]{10,}/.test(l));
  if (line1) {
    const body = line1.replace(/^P[N<]?RUS/, "");
    const [lastRaw = "", restRaw = ""] = body.split("<<");
    const restParts = restRaw.split("<").filter(Boolean);
    const decoded = [lastRaw, restParts[0] ?? "", restParts[1] ?? ""]
      .map(decodeRuMrzToken)
      .filter((w) => w.length >= 2);
    if (decoded.length >= 2) {
      fullName = decoded.join(" ");
    }
  }

  // Строка 2 MRZ: первые 9 символов содержат серию (первые 3 цифры) + номер (6 цифр),
  // далее RUS + YYMMDD (дата рождения) + 4-я цифра серии в конце строки
  const line2 = lines.find((l) => /^[0-9O]{9}[0-9O<]RUS[0-9O]{6}/.test(l));
  if (line2) {
    const norm = line2.replace(/O/g, "0");
    const numBlock = norm.slice(0, 9);
    const yy = Number(norm.slice(13, 15));
    const mm = norm.slice(15, 17);
    const dd = norm.slice(17, 19);
    if (Number.isInteger(yy) && Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      const year = yy <= 25 ? 2000 + yy : 1900 + yy;
      birthDate = `${year}-${mm}-${dd}`;
    }
    // 4-я цифра серии во внутреннем паспорте РФ находится в позиции 28 (после 7 знаков)
    const fourthDigit = norm.length > 28 && /\d/.test(norm[28]) ? norm[28] : "";
    if (/^\d{9}$/.test(numBlock)) {
      if (fourthDigit) {
        passportSeries = numBlock.slice(0, 3) + fourthDigit;
      }
      passportNumber = numBlock.slice(3, 9);
    }
  }

  return { fullName, passportSeries, passportNumber, birthDate };
}

function parseDmyDates(rawText: string): string[] {
  const out: string[] = [];
  const rx = /\b(0?[1-9]|[12]\d|3[01])[.\-/](0?[1-9]|1[0-2])[.\-/](19\d{2}|20\d{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(rawText)) !== null) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yyyy = m[3];
    out.push(`${yyyy}-${mm}-${dd}`);
  }
  return out;
}

function titleCaseRu(word: string): string {
  const clean = word.trim();
  if (!clean) return "";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function extractCyrillicFio(rawText: string): string | null {
  // 1) Поиск после явных меток «Фамилия / Имя / Отчество»
  const famMatch = rawText.match(/фамилия[:\s\n]+([А-ЯЁа-яё-]{2,30})/i);
  const nameMatch = rawText.match(/имя[:\s\n]+([А-ЯЁа-яё-]{2,30})/i);
  const patMatch = rawText.match(/отчество[:\s\n]+([А-ЯЁа-яё-]{2,30})/i);
  if (famMatch && nameMatch) {
    return [famMatch[1], nameMatch[1], patMatch?.[1] ?? ""]
      .filter(Boolean)
      .map(titleCaseRu)
      .join(" ");
  }

  // 2) Три подряд заглавных кириллических слова (типичный разворот паспорта / ЛМК)
  const stopWords = new Set([
    "РОССИЙСКАЯ", "ФЕДЕРАЦИЯ", "ПАСПОРТ", "ГРАЖДАНИНА", "ОТДЕЛОМ", "УФМС",
    "РОССИИ", "ОБЛАСТИ", "ГОРОДА", "РАЙОНА", "МЕДИЦИНСКАЯ", "КНИЖКА", "ЛИЧНАЯ",
    "ЦЕНТР", "ГИГИЕНЫ", "ЭПИДЕМИОЛОГИИ", "ВЫДАН", "ДАТА", "ВЫДАЧИ", "МЕСТО",
    "РОЖДЕНИЯ", "ПОЛ", "МУЖ", "ЖЕН", "КОД", "ПОДРАЗДЕЛЕНИЯ", "МОСКВА", "МОСКВЫ",
  ]);
  const tokens = rawText.match(/[А-ЯЁ]{2,25}/g) ?? [];
  const filtered = tokens.filter((t) => !stopWords.has(t));
  if (filtered.length >= 2) {
    return filtered.slice(0, 3).map(titleCaseRu).join(" ");
  }

  return null;
}

/**
 * Разбирает распознанный текст паспорта РФ, медкнижки (ЛМК) или ИНН
 * в структурированные поля для мгновенной подстановки в карточку сотрудника.
 */
export function parseRussianDocumentText(
  rawText: string,
  kind: ScanDocKind = "AUTO",
): ScannedDocumentFields {
  const text = rawText.replace(/\r/g, "");
  const low = text.toLowerCase();

  const looksLikeMedBook =
    kind === "MED_BOOK" ||
    (kind === "AUTO" &&
      /(медицинск|книжк|лмк|элмк|роспотреб|санэпид|аттестац|гигиен)/i.test(low));
  const looksLikePassport =
    kind === "PASSPORT" ||
    (kind === "AUTO" &&
      !looksLikeMedBook &&
      /(паспорт|российская федерация|уфмс|pnrus|фамилия)/i.test(low));

  let fullName: string | null = null;
  let birthDate: string | null = null;
  let passportSeries: string | null = null;
  let passportNumber: string | null = null;
  let medBookNumber: string | null = null;
  let medBookExpiresAt: string | null = null;
  let inn: string | null = null;
  let homeAddress: string | null = null;

  // 1. Валидный 12-значный ИНН (если есть на документе)
  const innCandidates = text.match(/\b\d{12}\b/g) ?? [];
  for (const cand of innCandidates) {
    if (validateRussianInn(cand)) {
      inn = cand;
      break;
    }
  }

  // 2. Разбор MRZ паспорта РФ
  if (looksLikePassport || kind === "AUTO") {
    const mrz = parseMrzFromText(text);
    if (mrz.fullName) fullName = mrz.fullName;
    if (mrz.birthDate) birthDate = mrz.birthDate;
    if (mrz.passportSeries) passportSeries = mrz.passportSeries;
    if (mrz.passportNumber) passportNumber = mrz.passportNumber;
  }

  // 3. Серия и номер паспорта РФ в тексте (4 + 6 цифр)
  if (looksLikePassport || (!looksLikeMedBook && !passportSeries)) {
    const pMatch =
      text.match(/\b(\d{2})\s+(\d{2})\s+(\d{6})\b/) ||
      text.match(/(?:серия|сер\.?|паспорт)?[^\d]{0,12}\b(\d{4})\s*[№N#-]?\s*(\d{6})\b/i);
    if (pMatch) {
      if (pMatch.length === 4) {
        passportSeries = `${pMatch[1]}${pMatch[2]}`;
        passportNumber = pMatch[3];
      } else if (pMatch.length === 3) {
        passportSeries = pMatch[1];
        passportNumber = pMatch[2];
      }
    }
  }

  // 4. Номер медкнижки (ЛМК / ЭЛМК)
  if (looksLikeMedBook) {
    const lmkMatch =
      text.match(/(?:№|N|ЛМК|ЭЛМК|книжк[аи]|бланк[а]?)\s*[:#№-]?\s*([0-9]{6,11})\b/i) ||
      text.match(/\b(\d{7,10})\b/);
    if (lmkMatch) {
      medBookNumber = lmkMatch[1];
    }
  }

  // 5. Даты: дата рождения (1945–2010) и срок действия ЛМК (будущие/свежие годы)
  const allDates = parseDmyDates(text);
  if (!birthDate) {
    const birthCandidate = allDates.find((d) => {
      const y = Number(d.slice(0, 4));
      return y >= 1945 && y <= 2009;
    });
    if (birthCandidate) birthDate = birthCandidate;
  }
  if (looksLikeMedBook && allDates.length > 0) {
    const futureOrRecent = allDates
      .filter((d) => Number(d.slice(0, 4)) >= 2024)
      .sort();
    if (futureOrRecent.length > 0) {
      medBookExpiresAt = futureOrRecent[futureOrRecent.length - 1];
    }
  }

  // 6. ФИО кириллицей (если не вытащили из MRZ)
  if (!fullName) {
    fullName = extractCyrillicFio(text);
  }

  // 7. Адрес прописки (если скан страницы регистрации паспорта)
  const addrMatch = text.match(
    /(?:г\.?\s*[А-ЯЁа-яё-]+[^\n]{5,90}(?:ул\.?|пр-?кт\.?|проспект|пер\.?|бул\.?|ш\.?)[^\n]{3,70})/i,
  );
  if (addrMatch) {
    homeAddress = addrMatch[0].replace(/\s+/g, " ").trim().slice(0, 160);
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
  if (homeAddress) detectedLabels.push(`Адрес найден`);

  const docType: ScannedDocumentFields["docType"] = looksLikeMedBook
    ? "MED_BOOK"
    : looksLikePassport || Boolean(passportSeries && passportNumber)
      ? "PASSPORT"
      : "UNKNOWN";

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
