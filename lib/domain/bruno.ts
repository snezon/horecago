import zlib from "zlib";

export type AnomalyCode =
  | "TOO_SHORT"
  | "OVER_PLANNED"
  | "EXTREME_DURATION"
  | "FORCED_CLOSE"
  | "LOCATION_MISMATCH";

export interface ShiftAnomaly {
  code: AnomalyCode;
  severity: "warning" | "error";
  label: string;
}

/**
 * Единый детектор аномалий чекина/табеля — работает и в нашем живом экране
 * `/hr/checkin`, и при разборе загруженного файла из Bruno `.xlsx`.
 *
 * Ловит все реальные кейсы из выгрузки Bruno:
 * - 21:03 → 21:04 (00:01) — «забыл отметиться утром, ткнул вечером старт/стоп»
 * - 12:20 → 09:52 (+1 день, 21:31, "Завершена принудительно") — забыл чекаут
 * - 10:57 → 11:00 (+1 день, 24:03, без замечаний!) — приписка +14 часов
 */
export function detectShiftAnomalies(input: {
  actualMinutes: number | null;
  plannedMinutes?: number | null;
  remarks?: string | null;
  startLocation?: string | null;
  endLocation?: string | null;
}): ShiftAnomaly[] {
  const anomalies: ShiftAnomaly[] = [];
  const mins = input.actualMinutes;

  if (input.remarks && /принудительно/i.test(input.remarks)) {
    anomalies.push({
      code: "FORCED_CLOSE",
      severity: "error",
      label: "Завершена принудительно (забыл чекаут)",
    });
  }

  if (mins != null) {
    if (mins < 30) {
      anomalies.push({
        code: "TOO_SHORT",
        severity: "error",
        label: `Подозрительно короткая смена (${mins} мин)`,
      });
    }
    if (mins >= 16 * 60) {
      anomalies.push({
        code: "EXTREME_DURATION",
        severity: "error",
        label: `Аномальная длительность (${(mins / 60).toFixed(1)} ч — вероятно, забыл чекаут)`,
      });
    } else if (
      input.plannedMinutes != null &&
      input.plannedMinutes > 0 &&
      mins > input.plannedMinutes + 120
    ) {
      anomalies.push({
        code: "OVER_PLANNED",
        severity: "warning",
        label: `Превышает план более чем на 2 ч (+${((mins - input.plannedMinutes) / 60).toFixed(1)} ч)`,
      });
    }
  }

  if (
    input.startLocation &&
    input.endLocation &&
    input.startLocation.trim().toLowerCase() !== input.endLocation.trim().toLowerCase()
  ) {
    anomalies.push({
      code: "LOCATION_MISMATCH",
      severity: "warning",
      label: `Разные точки старта/финиша (${input.startLocation} → ${input.endLocation})`,
    });
  }

  return anomalies;
}

export interface BrunoShiftRow {
  rowNumber: number;
  employeeName: string;
  dateRu: string; // ДД.ММ.ГГГГ
  dateIso: string | null; // YYYY-MM-DD
  startLocation: string;
  endLocation: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  durationLabel: string; // ЧЧ:ММ
  remarks: string;
  anomalies: ShiftAnomaly[];
}

export interface ParsedBrunoWorkbook {
  employeeSummary: Array<{
    employeeName: string;
    role: string;
    shiftsCount: number;
    totalMinutes: number;
    totalLabel: string;
    remarks: string;
  }>;
  shifts: BrunoShiftRow[];
  totalReportedMinutes: number;
  anomalyCount: number;
  cleanMinutes: number;
}

/**
 * Минимальный встроенный распаковщик ZIP (без внешних зависимостей) — читает
 * только нужные XML-файлы внутри `.xlsx` (DEFLATE или STORE).
 */
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Ищем End of Central Directory (PK\x05\x06) с конца файла
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Файл не является корректным архивом XLSX/ZIP");
  }

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let pos = cdOffset;
  for (let n = 0; n < cdEntries; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const compression = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf-8");

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);

    if (compression === 0) {
      entries.set(name, Buffer.from(compData));
    } else if (compression === 8) {
      entries.set(name, zlib.inflateRawSync(compData));
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
    const parts: string[] = [];
    for (const t of m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)) {
      parts.push(unescapeXml(t[1]));
    }
    out.push(parts.join(""));
  }
  return out;
}

function colLettersToIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "");
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
      const attrs = cm[1];
      const body = cm[2];
      const ref = attrs.match(/\br="([^"]+)"/)?.[1] ?? "";
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "";
      const colIdx = ref ? colLettersToIndex(ref) : row.length;

      let val = "";
      if (type === "s") {
        const idx = Number(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
        val = Number.isFinite(idx) ? (shared[idx] ?? "") : "";
      } else if (type === "inlineStr") {
        const parts: string[] = [];
        for (const t of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)) {
          parts.push(unescapeXml(t[1]));
        }
        val = parts.join("");
      } else {
        val = unescapeXml(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
      }
      row[colIdx] = val.trim();
    }
    if (row.some((cell) => cell)) rows.push(row);
  }
  return rows;
}

function excelDurationToMinutes(raw: string): number {
  if (!raw) return 0;
  // Формат ЧЧ:ММ строкой
  const hm = raw.match(/^(\d+):(\d{2})$/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  // В Excel длительность хранится как доля суток (0.5 = 12:00, 1.00208 = 24:03)
  const num = Number(raw.replace(",", "."));
  if (Number.isFinite(num) && num >= 0) {
    return Math.round(num * 24 * 60);
  }
  return 0;
}

export function formatMinutesHm(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function ruDateToIso(ru: string): string | null {
  const m = ru.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Парсит реальную выгрузку Bruno `.xlsx` (2 листа: «Табель учета рабочего времени»
 * и «Смены сотрудников») и сразу находит все аномалии.
 */
export function parseBrunoXlsx(buf: Buffer): ParsedBrunoWorkbook {
  const entries = readZipEntries(buf);
  const sharedXml = entries.get("xl/sharedStrings.xml")?.toString("utf-8") ?? "";
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];

  const wbXml = entries.get("xl/workbook.xml")?.toString("utf-8") ?? "";
  const sheetNames: string[] = [];
  for (const m of wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/gi)) {
    sheetNames.push(unescapeXml(m[1]));
  }

  let summaryRows: string[][] = [];
  let shiftRows: string[][] = [];

  for (let i = 0; i < sheetNames.length; i++) {
    const xml = entries.get(`xl/worksheets/sheet${i + 1}.xml`)?.toString("utf-8");
    if (!xml) continue;
    const rows = parseSheetRows(xml, shared);
    const header = (rows[0] ?? []).join(" ").toLowerCase();
    if (header.includes("начало смены") || header.includes("место начала")) {
      shiftRows = rows;
    } else if (header.includes("количество смен") || header.includes("сотрудник")) {
      summaryRows = rows;
    }
  }

  // Фолбэк: если лист один и это смены
  if (shiftRows.length === 0 && entries.has("xl/worksheets/sheet2.xml")) {
    shiftRows = parseSheetRows(entries.get("xl/worksheets/sheet2.xml")!.toString("utf-8"), shared);
  }

  const employeeSummary = summaryRows.slice(1).map((r) => {
    const mins = excelDurationToMinutes(r[3] ?? "");
    return {
      employeeName: r[0] ?? "",
      role: r[1] ?? "",
      shiftsCount: Number(r[2] ?? 0) || 0,
      totalMinutes: mins,
      totalLabel: formatMinutesHm(mins),
      remarks: r[5] ?? "",
    };
  });

  const shifts: BrunoShiftRow[] = shiftRows.slice(1).map((r, idx) => {
    const employeeName = r[0] ?? "";
    const dateRu = r[1] ?? "";
    const startLocation = r[2] ?? "";
    const endLocation = r[3] ?? "";
    const startTime = r[4] ?? "";
    const endTime = r[5] ?? "";
    const durationMinutes = excelDurationToMinutes(r[6] ?? "");
    const remarks = r[8] ?? "";

    const anomalies = detectShiftAnomalies({
      actualMinutes: durationMinutes,
      remarks: remarks === "Нет" ? null : remarks,
      startLocation,
      endLocation,
    });

    return {
      rowNumber: idx + 2,
      employeeName,
      dateRu,
      dateIso: ruDateToIso(dateRu),
      startLocation,
      endLocation,
      startTime,
      endTime,
      durationMinutes,
      durationLabel: formatMinutesHm(durationMinutes),
      remarks,
      anomalies,
    };
  });

  const totalReportedMinutes = shifts.reduce((acc, s) => acc + s.durationMinutes, 0);
  const anomalyCount = shifts.filter((s) => s.anomalies.length > 0).length;
  const cleanMinutes = shifts
    .filter((s) => !s.anomalies.some((a) => a.severity === "error"))
    .reduce((acc, s) => acc + s.durationMinutes, 0);

  return {
    employeeSummary,
    shifts,
    totalReportedMinutes,
    anomalyCount,
    cleanMinutes,
  };
}
