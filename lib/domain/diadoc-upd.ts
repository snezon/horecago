import crypto from "crypto";
import zlib from "zlib";
import type { AgencyTimesheetSummary, TimesheetDetailRow } from "./vms";
import { csvCell } from "@/lib/csv";
import { PLATFORM_COMMISSION_PCT } from "@/lib/domain/finance-shared";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const MSK_OFFSET_MS = 3 * 3_600_000;

function fmtDateRu(d: Date): string {
  const msk = new Date(d.getTime() + MSK_OFFSET_MS);
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const mm = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = msk.getUTCFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function fmtDateCompact(d: Date): string {
  const msk = new Date(d.getTime() + MSK_OFFSET_MS);
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const mm = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = msk.getUTCFullYear();
  return `${yyyy}${mm}${dd}`;
}

function fmtTimeDot(d: Date): string {
  const msk = new Date(d.getTime() + MSK_OFFSET_MS);
  const hh = String(msk.getUTCHours()).padStart(2, "0");
  const mm = String(msk.getUTCMinutes()).padStart(2, "0");
  const ss = String(msk.getUTCSeconds()).padStart(2, "0");
  return `${hh}.${mm}.${ss}`;
}

function fmtDec(n: number): string {
  return n.toFixed(2);
}

/**
 * Кодирует UTF-8 строку в буфер Windows-1251 — стандартная кодировка для
 * XML-файлов УПД ФНС 5.03 (Приказ 970) при загрузке в Контур.Диадок.
 */
export function encodeWindows1251(str: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code >= 0x0410 && code <= 0x044f) {
      bytes.push(code - 0x0410 + 0xc0);
    } else if (code === 0x0401) {
      bytes.push(0xa8); // Ё
    } else if (code === 0x0451) {
      bytes.push(0xb8); // ё
    } else if (code === 0x2116) {
      bytes.push(0xb9); // №
    } else if (code === 0x00ab) {
      bytes.push(0xab); // «
    } else if (code === 0x00bb) {
      bytes.push(0xbb); // »
    } else if (code === 0x2013) {
      bytes.push(0x96); // –
    } else if (code === 0x2014) {
      bytes.push(0x97); // —
    } else if (code === 0x00a0) {
      bytes.push(0xa0); // NBSP
    } else {
      bytes.push(0x3f); // '?'
    }
  }
  return Buffer.from(bytes);
}

/**
 * Декодирует буфер Windows-1251 или UTF-8 в JS-строку.
 */
export function decodeDiadocBuffer(buf: Buffer): string {
  const head = buf.subarray(0, 120).toString("latin1").toLowerCase();
  if (head.includes("utf-8")) {
    return buf.toString("utf-8");
  }
  const chars: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b < 0x80) {
      chars.push(String.fromCharCode(b));
    } else if (b >= 0xc0 && b <= 0xff) {
      chars.push(String.fromCharCode(b - 0xc0 + 0x0410));
    } else if (b === 0xa8) {
      chars.push("\u0401");
    } else if (b === 0xb8) {
      chars.push("\u0451");
    } else if (b === 0xb9) {
      chars.push("\u2116");
    } else if (b === 0xab) {
      chars.push("\u00ab");
    } else if (b === 0xbb) {
      chars.push("\u00bb");
    } else if (b === 0x96) {
      chars.push("\u2013");
    } else if (b === 0x97) {
      chars.push("\u2014");
    } else if (b === 0xa0) {
      chars.push(" ");
    } else {
      chars.push("?");
    }
  }
  return chars.join("");
}

const MAX_UPD_ZIP_SCAN = 256;
const MAX_UPD_XML_FILES = 25;
const MAX_UPD_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_UPD_TOTAL_BYTES = 30 * 1024 * 1024;

export function isZipBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05)
  );
}

/**
 * Безопасно извлекает все `.xml`-файлы из ZIP-архива (Диадок / HR-агентство)
 * с защитой от ZIP-бомб и path traversal.
 * Если загружен обычный `.xml` — возвращает его напрямую.
 */
export function extractUpdXmlsFromUpload(
  buf: Buffer,
  originalFileName = "upd.xml",
): { isArchive: boolean; files: Array<{ fileName: string; xml: string }> } {
  const looksZip = isZipBuffer(buf) || originalFileName.toLowerCase().endsWith(".zip");
  if (!looksZip) {
    return {
      isArchive: false,
      files: [{ fileName: originalFileName, xml: decodeDiadocBuffer(buf) }],
    };
  }

  if (buf.length < 22) {
    throw new Error("Файл не является корректным ZIP-архивом");
  }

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
  if (eocdOffset === -1 || eocdOffset + 20 > buf.length) {
    throw new Error("ZIP-архив повреждён или имеет неподдерживаемый формат");
  }

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdEntries > MAX_UPD_ZIP_SCAN || cdOffset >= buf.length) {
    throw new Error("ZIP-архив содержит слишком много файлов или повреждён");
  }

  const extracted: Array<{ fileName: string; xml: string }> = [];
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let n = 0; n < cdEntries; n++) {
    if (pos + 46 > buf.length) break;
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;

    const compression = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > buf.length) break;

    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf-8");
    pos += 46 + nameLen + extraLen + commentLen;

    const normalized = rawName.replace(/\\/g, "/");
    if (
      normalized.endsWith("/") ||
      normalized.startsWith("/") ||
      normalized.includes("..") ||
      normalized.startsWith("__MACOSX/") ||
      !normalized.toLowerCase().endsWith(".xml")
    ) {
      continue;
    }

    if (extracted.length >= MAX_UPD_XML_FILES) break;
    if (uncompSize > MAX_UPD_ENTRY_BYTES) {
      throw new Error("XML-файл внутри архива превышает допустимый размер (10 МБ)");
    }
    if (localHeaderOffset + 30 > buf.length) {
      throw new Error("Повреждённый заголовок файла в ZIP-архиве");
    }

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart < 0 || dataStart + compSize > buf.length) {
      throw new Error("Повреждённые границы данных в ZIP-архиве");
    }

    const compData = buf.subarray(dataStart, dataStart + compSize);
    let data: Buffer;
    if (compression === 0) {
      data = compData;
    } else if (compression === 8) {
      data = zlib.inflateRawSync(compData, { maxOutputLength: MAX_UPD_ENTRY_BYTES });
    } else {
      continue;
    }

    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UPD_TOTAL_BYTES) {
      throw new Error("Суммарный объём XML в архиве превышает безопасный лимит (30 МБ)");
    }

    const baseName = normalized.split("/").pop() || normalized;
    extracted.push({
      fileName: baseName,
      xml: decodeDiadocBuffer(data),
    });
  }

  // Ставим основные файлы продавца (ON_NSCHFDOPPR / ON_SCHFDOPPR) первыми
  extracted.sort((a, b) => {
    const aMain = /^ON_N?SCHFDOPPR/i.test(a.fileName) ? 0 : 1;
    const bMain = /^ON_N?SCHFDOPPR/i.test(b.fileName) ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return a.fileName.localeCompare(b.fileName);
  });

  return { isArchive: true, files: extracted };
}

export interface GenerateUpdInput {
  docNumber: string;
  docDate: Date;
  periodFrom: Date;
  periodTo: Date;
  buyer: {
    legalName: string;
    inn: string;
    kpp?: string | null;
    edoId?: string | null;
  };
  summary: AgencyTimesheetSummary;
  now?: Date;
}

/**
 * Генерирует XML УПД формата ФНС 5.03 (КНД 1115131, ON_NSCHFDOPPR),
 * совместимый с реальными документами Контур.Диадок для отелей Cosmos:
 * - ОКЕИ 356 («Час»), ПрТовРаб="3" (услуга)
 * - Группировка строк по подразделениям (ЦФО) и ставке
 * - Поддержка НДС 22% / 20% / 7% / 5% / без НДС
 */
export function generateUpdXml503(input: GenerateUpdInput): {
  filename: string;
  xml: string;
  buffer: Buffer;
} {
  const now = input.now ?? new Date();
  const seller = input.summary;
  const sellerName = seller.agencyLegalName || seller.agencyName;
  const sellerInn = seller.agencyInn || "0000000000";
  const sellerKpp = seller.agencyKpp || "000000000";
  const buyerInn = input.buyer.inn || "0000000000";
  const buyerKpp = input.buyer.kpp || "000000000";

  const sellerIsIp = sellerInn.replace(/\D/g, "").length === 12;
  const buyerIsIp = buyerInn.replace(/\D/g, "").length === 12;
  const buyerEdo = input.buyer.edoId || (buyerIsIp ? `2BM-${buyerInn}` : `2BM-${buyerInn}-${buyerKpp}`);
  const sellerEdo = seller.agencyEdoId || (sellerIsIp ? `2BM-${sellerInn}` : `2BM-${sellerInn}-${sellerKpp}`);
  const sellerComposerLabel = sellerIsIp
    ? `${sellerName}, ИНН ${sellerInn}`
    : `${sellerName}, ИНН/КПП ${sellerInn}/${sellerKpp}`;
  const guid = crypto.randomUUID();
  const idFile = `ON_NSCHFDOPPR_${buyerEdo}_${sellerEdo}_${fmtDateCompact(now)}_${guid}_0_0_0_0_0_00`;

  const periodStr = `за период с ${fmtDateRu(input.periodFrom)} по ${fmtDateRu(input.periodTo)} г.`;
  const contractSuffix = seller.contractNumber
    ? `, согласно Приложению № 1 к Договору № ${seller.contractNumber}${seller.contractDate ? ` от ${seller.contractDate} г.` : ""}`
    : "";

  const vatLabel = seller.vatRate > 0 ? `${seller.vatRate}%` : "без НДС";

  const rowsXml = seller.groupedLines
    .map((line, idx) => {
      const name = `${line.serviceName} ${periodStr}${contractSuffix} ${line.departmentName}`;
      const sumNalBlock =
        seller.vatRate > 0
          ? `<СумНал><СумНал>${fmtDec(line.vatAmount)}</СумНал></СумНал>`
          : `<СумНал><БезНДС>без НДС</БезНДС></СумНал>`;

      return `      <СведТов НомСтр="${idx + 1}" НаимТов="${escapeXml(name)}" ОКЕИ_Тов="356" НаимЕдИзм="Час" КолТов="${fmtDec(line.hours)}" ЦенаТов="${fmtDec(line.hourlyRate)}" СтТовБезНДС="${fmtDec(line.subtotal)}" НалСт="${vatLabel}" СтТовУчНал="${fmtDec(line.totalWithVat)}">
        <ДопСведТов ПрТовРаб="3" />
        <Акциз><БезАкциз>без акциза</БезАкциз></Акциз>
        ${sumNalBlock}
      </СведТов>`;
    })
    .join("\r\n");

  const totalVatBlock =
    seller.vatRate > 0
      ? `<СумНалВсего><СумНал>${fmtDec(seller.vatAmount)}</СумНал></СумНалВсего>`
      : `<СумНалВсего><БезНДС>без НДС</БезНДС></СумНалВсего>`;

  const osnPerXml = seller.contractNumber
    ? `<ОснПер РеквНаимДок="Договор" РеквНомерДок="${escapeXml(seller.contractNumber)}"${seller.contractDate ? ` РеквДатаДок="${escapeXml(seller.contractDate)}"` : ""} />`
    : `<ОснПер РеквНаимДок="Без документа-основания" />`;

  const formatPartyIdXml = (name: string, inn: string, kpp: string): string => {
    const digits = inn.replace(/\D/g, "");
    if (digits.length === 12) {
      // Формат ФНС 5.03 для ИП (12-значный ИНН): тег <СвИП> с <ФИО>
      const cleaned = name.replace(/^ИП\s+/i, "").trim();
      const [fam = cleaned || "ИП", im = "-", otch] = cleaned.split(/\s+/);
      return `<СвИП ИННФЛ="${escapeXml(digits)}"><ФИО Фамилия="${escapeXml(fam)}" Имя="${escapeXml(im)}"${otch ? ` Отчество="${escapeXml(otch)}"` : ""} /></СвИП>`;
    }
    return `<СвЮЛУч НаимОрг="${escapeXml(name)}" ИННЮЛ="${escapeXml(inn)}" КПП="${escapeXml(kpp)}" />`;
  };

  const sellerPartyXml = formatPartyIdXml(sellerName, sellerInn, sellerKpp);
  const buyerPartyXml = formatPartyIdXml(input.buyer.legalName, buyerInn, buyerKpp);

  const xml = `<?xml version="1.0" encoding="windows-1251"?>\r\n<Файл ИдФайл="${escapeXml(idFile)}" ВерсФорм="5.03" ВерсПрог="Horeca.tech VMS 1.0">\r\n  <Документ КНД="1115131" Функция="СЧФДОП" ПоФактХЖ="Документ об отгрузке товаров (выполнении работ), передаче имущественных прав (документ об оказании услуг)" НаимДокОпр="Универсальный передаточный документ" ДатаИнфПр="${fmtDateRu(now)}" ВремИнфПр="${fmtTimeDot(now)}" НаимЭконСубСост="${escapeXml(sellerComposerLabel)}">\r\n    <СвСчФакт НомерДок="${escapeXml(input.docNumber)}" ДатаДок="${fmtDateRu(input.docDate)}">\r\n      <СвПрод>\r\n        <ИдСв>\r\n          ${sellerPartyXml}\r\n        </ИдСв>\r\n      </СвПрод>\r\n      <ДокПодтвОтгрНом РеквНаимДок="Универсальный передаточный документ" РеквНомерДок="${escapeXml(input.docNumber)}" РеквДатаДок="${fmtDateRu(input.docDate)}" />\r\n      <СвПокуп>\r\n        <ИдСв>\r\n          ${buyerPartyXml}\r\n        </ИдСв>\r\n      </СвПокуп>\r\n      <ДенИзм КодОКВ="643" НаимОКВ="Российский рубль" />\r\n    </СвСчФакт>\r\n    <ТаблСчФакт>\r\n${rowsXml}\r\n      <ВсегоОпл СтТовБезНДСВсего="${fmtDec(seller.subtotal)}" СтТовУчНалВсего="${fmtDec(seller.totalWithVat)}">\r\n        ${totalVatBlock}\r\n      </ВсегоОпл>\r\n    </ТаблСчФакт>\r\n    <СвПродПер>\r\n      <СвПер СодОпер="Товары переданы, работы сданы, услуги оказаны" ДатаПер="${fmtDateRu(input.docDate)}">\r\n        ${osnPerXml}\r\n      </СвПер>\r\n    </СвПродПер>\r\n  </Документ>\r\n</Файл>\r\n`;

  return {
    filename: `${idFile}.xml`,
    xml,
    buffer: encodeWindows1251(xml),
  };
}

function formatPartyIdXml(name: string, inn: string, kpp: string): string {
  const digits = inn.replace(/\D/g, "");
  if (digits.length === 12) {
    // Формат ФНС 5.03 для ИП (12-значный ИНН): тег <СвИП> с <ФИО>
    const cleaned = name
      .replace(/^(?:ИП|ИНДИВИДУАЛЬНЫЙ\s+ПРЕДПРИНИМАТЕЛЬ)\s+/i, "")
      .trim();
    const [fam = cleaned || "ИП", im = "-", otch] = cleaned.split(/\s+/);
    return `<СвИП ИННФЛ="${escapeXml(digits)}"><ФИО Фамилия="${escapeXml(fam)}" Имя="${escapeXml(im)}"${otch ? ` Отчество="${escapeXml(otch)}"` : ""} /></СвИП>`;
  }
  return `<СвЮЛУч НаимОрг="${escapeXml(name)}" ИННЮЛ="${escapeXml(inn)}" КПП="${escapeXml(kpp)}" />`;
}

export function commissionUpdNumber(invoiceNumber: string): string {
  const trimmed = invoiceNumber.trim();
  if (/^DEP-/i.test(trimmed)) {
    return trimmed.replace(/^DEP-/i, "УПД-");
  }
  return `УПД-${trimmed}`;
}

export interface GenerateCommissionUpdInput {
  docNumber: string;
  docDate: Date;
  invoiceNumber: string;
  invoiceDate: Date;
  paymentDocNumber?: string | null;
  paymentDocDate?: Date | null;
  seller: {
    legalName: string;
    inn: string;
    kpp?: string | null;
    ogrnip?: string | null;
    ogrnipDate?: string | null;
    edoId?: string | null;
  };
  buyer: {
    legalName: string;
    inn: string;
    kpp?: string | null;
    edoId?: string | null;
  };
  commissionWithoutVat: number;
  vatRate: number;
  vatAmount: number;
  commissionTotalWithVat: number;
  serviceName?: string;
  now?: Date;
}

/**
 * Генерирует XML УПД формата ФНС 5.03 (КНД 1115131, Функция="СЧФДОП", статус 1)
 * на агентское вознаграждение (комиссию 5%) по агентской оферте Horeca.tech.
 */
export function generateCommissionUpdXml503(input: GenerateCommissionUpdInput): {
  filename: string;
  xml: string;
  buffer: Buffer;
} {
  const now = input.now ?? new Date();
  const sellerInn = input.seller.inn || "0000000000";
  const sellerKpp = input.seller.kpp || "000000000";
  const buyerInn = input.buyer.inn || "0000000000";
  const buyerKpp = input.buyer.kpp || "000000000";

  const sellerIsIp = sellerInn.replace(/\D/g, "").length === 12;
  const buyerIsIp = buyerInn.replace(/\D/g, "").length === 12;
  const sellerEdo =
    input.seller.edoId || (sellerIsIp ? `2BM-${sellerInn}` : `2BM-${sellerInn}-${sellerKpp}`);
  const buyerEdo =
    input.buyer.edoId || (buyerIsIp ? `2BM-${buyerInn}` : `2BM-${buyerInn}-${buyerKpp}`);
  const sellerComposerLabel = sellerIsIp
    ? `${input.seller.legalName}, ИНН ${sellerInn}`
    : `${input.seller.legalName}, ИНН/КПП ${sellerInn}/${sellerKpp}`;

  const guid = crypto.randomUUID();
  const idFile = `ON_NSCHFDOPPR_${buyerEdo}_${sellerEdo}_${fmtDateCompact(now)}_${guid}_0_0_0_0_0_00`;

  const invoiceDateRu = fmtDateRu(input.invoiceDate);
  const docDateRu = fmtDateRu(input.docDate);
  const vatLabel = input.vatRate > 0 ? `${input.vatRate}%` : "без НДС";

  const serviceName =
    input.serviceName?.trim() ||
    `Агентское вознаграждение (${PLATFORM_COMMISSION_PCT}%) по агентской оферте Horeca.tech по счёту № ${input.invoiceNumber} от ${invoiceDateRu} г.`;
  const sumNalBlock =
    input.vatRate > 0
      ? `<СумНал><СумНал>${fmtDec(input.vatAmount)}</СумНал></СумНал>`
      : `<СумНал><БезНДС>без НДС</БезНДС></СумНал>`;
  const totalVatBlock =
    input.vatRate > 0
      ? `<СумНалВсего><СумНал>${fmtDec(input.vatAmount)}</СумНал></СумНалВсего>`
      : `<СумНалВсего><БезНДС>без НДС</БезНДС></СумНалВсего>`;

  const prdXml =
    input.paymentDocNumber && input.paymentDocDate
      ? `\r\n      <СвПРД НомерПРД="${escapeXml(input.paymentDocNumber.slice(0, 30))}" ДатаПРД="${fmtDateRu(input.paymentDocDate)}" />`
      : "";

  const sellerPartyXml = formatPartyIdXml(input.seller.legalName, sellerInn, sellerKpp);
  const buyerPartyXml = formatPartyIdXml(input.buyer.legalName, buyerInn, buyerKpp);

  const rowXml = `      <СведТов НомСтр="1" НаимТов="${escapeXml(serviceName)}" ОКЕИ_Тов="876" НаимЕдИзм="усл. ед." КолТов="1.00" ЦенаТов="${fmtDec(input.commissionWithoutVat)}" СтТовБезНДС="${fmtDec(input.commissionWithoutVat)}" НалСт="${vatLabel}" СтТовУчНал="${fmtDec(input.commissionTotalWithVat)}">
        <ДопСведТов ПрТовРаб="3" />
        <Акциз><БезАкциз>без акциза</БезАкциз></Акциз>
        ${sumNalBlock}
      </СведТов>`;

  const cleanedSellerName = input.seller.legalName
    .replace(/^(?:ИП|ИНДИВИДУАЛЬНЫЙ\s+ПРЕДПРИНИМАТЕЛЬ)\s+/i, "")
    .trim();
  const [sFam = cleanedSellerName || "ИП", sIm = "-", sOtch] = cleanedSellerName.split(/\s+/);
  const signerBasis = input.seller.ogrnip
    ? `ОГРНИП ${input.seller.ogrnip}${input.seller.ogrnipDate ? ` от ${input.seller.ogrnipDate}` : ""}`
    : "Свидетельство о государственной регистрации ИП";
  const signerXml = sellerIsIp
    ? `\r\n    <Подписант СпосПодтПолном="1" ОснПолн="${escapeXml(signerBasis)}">\r\n      <ФИО Фамилия="${escapeXml(sFam)}" Имя="${escapeXml(sIm)}"${sOtch ? ` Отчество="${escapeXml(sOtch)}"` : ""} />\r\n    </Подписант>`
    : "";

  const xml = `<?xml version="1.0" encoding="windows-1251"?>\r\n<Файл ИдФайл="${escapeXml(idFile)}" ВерсФорм="5.03" ВерсПрог="Horeca.tech VMS 1.0">\r\n  <Документ КНД="1115131" Функция="СЧФДОП" ПоФактХЖ="Документ об отгрузке товаров (выполнении работ), передаче имущественных прав (документ об оказании услуг)" НаимДокОпр="Универсальный передаточный документ" ДатаИнфПр="${fmtDateRu(now)}" ВремИнфПр="${fmtTimeDot(now)}" НаимЭконСубСост="${escapeXml(sellerComposerLabel)}">\r\n    <СвСчФакт НомерДок="${escapeXml(input.docNumber)}" ДатаДок="${docDateRu}">\r\n      <СвПрод>\r\n        <ИдСв>\r\n          ${sellerPartyXml}\r\n        </ИдСв>\r\n      </СвПрод>${prdXml}\r\n      <ДокПодтвОтгрНом РеквНаимДок="Универсальный передаточный документ" РеквНомерДок="${escapeXml(input.docNumber)}" РеквДатаДок="${docDateRu}" />\r\n      <СвПокуп>\r\n        <ИдСв>\r\n          ${buyerPartyXml}\r\n        </ИдСв>\r\n      </СвПокуп>\r\n      <ДенИзм КодОКВ="643" НаимОКВ="Российский рубль" />\r\n    </СвСчФакт>\r\n    <ТаблСчФакт>\r\n${rowXml}\r\n      <ВсегоОпл СтТовБезНДСВсего="${fmtDec(input.commissionWithoutVat)}" СтТовУчНалВсего="${fmtDec(input.commissionTotalWithVat)}">\r\n        ${totalVatBlock}\r\n      </ВсегоОпл>\r\n    </ТаблСчФакт>\r\n    <СвПродПер>\r\n      <СвПер СодОпер="Услуги оказаны в полном объёме" ДатаПер="${docDateRu}">\r\n        <ОснПер РеквНаимДок="Агентская оферта Horeca.tech; Счёт на оплату" РеквНомерДок="${escapeXml(input.invoiceNumber)}" РеквДатаДок="${invoiceDateRu}" />\r\n      </СвПер>\r\n    </СвПродПер>${signerXml}\r\n  </Документ>\r\n</Файл>\r\n`;

  return {
    filename: `${idFile}.xml`,
    xml,
    buffer: encodeWindows1251(xml),
  };
}

export interface ParsedUpdLine {
  lineNumber: number;
  name: string;
  unit: string;
  hours: number;
  hourlyRate: number;
  subtotal: number;
  vatRate: string;
  totalWithVat: number;
}

export interface ParsedUpdDocument {
  docNumber: string;
  docDate: string;
  sellerName: string;
  sellerInn: string;
  buyerName: string;
  buyerInn: string;
  lines: ParsedUpdLine[];
  totalHours: number;
  subtotal: number;
  totalWithVat: number;
}

function getAttr(tag: string, name: string): string {
  const re = new RegExp(`${name}=(?:"([^"]*)"|'([^']*)')`, "i");
  const m = tag.match(re);
  if (!m) return "";
  return (m[1] ?? m[2] ?? "")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseOptionalNumberAttr(tag: string, name: string): number | null {
  const raw = getAttr(tag, name).trim().replace(",", ".");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Нормализует ставку НДС из атрибута НалСт (например "без НДС", "0%", "20%", "20/120") в целое число %. */
function parseUpdVatRate(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("без ндс") || s === "0%" || s === "0") return 0;
  const m = s.match(/^(\d{1,2})(?:\/\d{2,3})?%?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** Линейное извлечение первого блока `<Tag...>...</Tag>` без ReDoS. */
function sliceXmlBlock(xml: string, tagName: string): string {
  const lower = xml.toLowerCase();
  const open = `<${tagName.toLowerCase()}`;
  const close = `</${tagName.toLowerCase()}>`;
  const start = lower.indexOf(open);
  if (start === -1) return "";
  const end = lower.indexOf(close, start + open.length);
  if (end === -1) return "";
  return xml.slice(start, end + close.length);
}

function parsePartyFromBlock(block: string): { name: string; inn: string } {
  const ulTag = block.match(/<СвЮЛУч(?=\s|\/|>)[^>]*>/i)?.[0] ?? "";
  if (ulTag) {
    return {
      name: getAttr(ulTag, "НаимОрг"),
      inn: getAttr(ulTag, "ИННЮЛ"),
    };
  }
  const ipTag = block.match(/<СвИП(?=\s|\/|>)[^>]*>/i)?.[0] ?? "";
  if (ipTag) {
    const fioTag = block.match(/<ФИО(?=\s|\/|>)[^>]*>/i)?.[0] ?? "";
    const fio = [
      getAttr(fioTag, "Фамилия"),
      getAttr(fioTag, "Имя"),
      getAttr(fioTag, "Отчество"),
    ]
      .filter(Boolean)
      .join(" ");
    return {
      name: fio ? `ИП ${fio}` : "ИП",
      inn: getAttr(ipTag, "ИННФЛ"),
    };
  }
  return { name: "", inn: "" };
}

/**
 * Парсит входящий XML УПД из Контур.Диадок (`ON_NSCHFDOPPR_*.xml`) для мгновенной
 * авто-сверки бухгалтерией против подтверждённого табеля отеля.
 */
export function parseUpdXml(xml: string): ParsedUpdDocument {
  const sfMatch = xml.match(/<СвСчФакт(?=\s|\/|>)[^>]*>/i)?.[0] ?? "";
  const docNumber = getAttr(sfMatch, "НомерДок");
  const docDate = getAttr(sfMatch, "ДатаДок");

  const seller = parsePartyFromBlock(sliceXmlBlock(xml, "СвПрод"));
  const sellerName = seller.name;
  const sellerInn = seller.inn;

  const buyer = parsePartyFromBlock(sliceXmlBlock(xml, "СвПокуп"));
  const buyerName = buyer.name;
  const buyerInn = buyer.inn;

  const lines: ParsedUpdLine[] = [];
  const rowMatches = xml.matchAll(/<СведТов(?=\s|\/|>)([^>]*)>/gi);
  for (const m of rowMatches) {
    const attrs = m[1];
    lines.push({
      lineNumber: Number(getAttr(attrs, "НомСтр")) || lines.length + 1,
      name: getAttr(attrs, "НаимТов"),
      unit: getAttr(attrs, "НаимЕдИзм"),
      hours: Number(getAttr(attrs, "КолТов")) || 0,
      hourlyRate: Number(getAttr(attrs, "ЦенаТов")) || 0,
      subtotal: Number(getAttr(attrs, "СтТовБезНДС")) || 0,
      vatRate: getAttr(attrs, "НалСт"),
      totalWithVat: Number(getAttr(attrs, "СтТовУчНал")) || 0,
    });
  }

  const totalTag = xml.match(/<ВсегоОпл(?=\s|\/|>)[^>]*>/i)?.[0] ?? "";
  // FIN-11: явный 0.00 в <ВсегоОпл> не должен молча подменяться суммой строк через `||`
  const parsedSubtotalAttr = parseOptionalNumberAttr(totalTag, "СтТовБезНДСВсего");
  const parsedTotalWithVatAttr = parseOptionalNumberAttr(totalTag, "СтТовУчНалВсего");
  const subtotal =
    parsedSubtotalAttr !== null
      ? parsedSubtotalAttr
      : lines.reduce((acc, l) => acc + l.subtotal, 0);
  const totalWithVat =
    parsedTotalWithVatAttr !== null
      ? parsedTotalWithVatAttr
      : lines.reduce((acc, l) => acc + l.totalWithVat, 0);
  const totalHours = Math.round(lines.reduce((acc, l) => acc + l.hours, 0) * 100) / 100;

  return {
    docNumber,
    docDate,
    sellerName,
    sellerInn,
    buyerName,
    buyerInn,
    lines,
    totalHours,
    subtotal: Math.round(subtotal * 100) / 100,
    totalWithVat: Math.round(totalWithVat * 100) / 100,
  };
}

export interface UpdReconciliationResult {
  upd: ParsedUpdDocument;
  matchedAgency: string | null;
  systemHours: number;
  systemSubtotal: number;
  systemTotalWithVat: number;
  hoursDiff: number;
  subtotalDiff: number;
  totalWithVatDiff: number;
  buyerInnOk?: boolean;
  status: "EXACT_MATCH" | "DISCREPANCY" | "AGENCY_NOT_FOUND";
  lineChecks: Array<{
    updLine: ParsedUpdLine;
    matchedDepartment: string | null;
    systemHours: number;
    systemRate: number | null;
    hoursDiff: number;
    rateDiff: number;
    ok: boolean;
  }>;
}

/**
 * Сверяет входящий УПД из Диадока с подтверждённым табелем отеля за период.
 */
export function reconcileUpdWithTimesheet(
  upd: ParsedUpdDocument,
  agencies: AgencyTimesheetSummary[],
  expectedBuyerInn?: string | null,
): UpdReconciliationResult {
  const matchedByInn = agencies.find(
    (a) => a.agencyInn && upd.sellerInn && a.agencyInn === upd.sellerInn,
  );
  // Не подставляем единственное агентство, если оба ИНН указаны и явно не совпадают
  const singleFallback =
    agencies.length === 1 &&
    !(agencies[0].agencyInn && upd.sellerInn && agencies[0].agencyInn !== upd.sellerInn)
      ? agencies[0]
      : undefined;
  const matched = matchedByInn ?? singleFallback;

  if (!matched) {
    return {
      upd,
      matchedAgency: null,
      systemHours: 0,
      systemSubtotal: 0,
      systemTotalWithVat: 0,
      hoursDiff: upd.totalHours,
      subtotalDiff: upd.subtotal,
      totalWithVatDiff: upd.totalWithVat,
      status: "AGENCY_NOT_FOUND",
      lineChecks: upd.lines.map((l) => ({
        updLine: l,
        matchedDepartment: null,
        systemHours: 0,
        systemRate: null,
        hoursDiff: l.hours,
        rateDiff: l.hourlyRate,
        ok: false,
      })),
    };
  }

  const usedIndices = new Set<number>();
  // Сортируем кандидатов от самых длинных названий подразделений к коротким,
  // чтобы «Ресторан Форрест» матчился раньше префикса «Ресторан» (H-5).
  const orderedCandidates = matched.groupedLines
    .map((g, idx) => ({ g, idx }))
    .sort((a, b) => b.g.departmentName.length - a.g.departmentName.length);

  const lineChecks = upd.lines.map((l) => {
    const lowerName = l.name.toLowerCase();

    // Все уровни сопоставления строго исключают уже использованные строки (!usedIndices.has(idx));
    // на 1-м уровне проверяем также совпадение ставки для отделов с несколькими грейдами/экстрастаффом.
    const pick =
      orderedCandidates.find(
        ({ g, idx }) =>
          !usedIndices.has(idx) &&
          lowerName.includes(g.departmentName.toLowerCase()) &&
          lowerName.includes(g.serviceName.toLowerCase()) &&
          Math.abs(l.hourlyRate - g.hourlyRate) < 0.01,
      ) ??
      orderedCandidates.find(
        ({ g, idx }) =>
          !usedIndices.has(idx) &&
          lowerName.includes(g.departmentName.toLowerCase()) &&
          lowerName.includes(g.serviceName.toLowerCase()),
      ) ??
      orderedCandidates.find(
        ({ g, idx }) =>
          !usedIndices.has(idx) &&
          lowerName.includes(g.departmentName.toLowerCase()) &&
          Math.abs(l.hourlyRate - g.hourlyRate) < 0.01,
      ) ??
      orderedCandidates.find(
        ({ g, idx }) =>
          !usedIndices.has(idx) && lowerName.includes(g.departmentName.toLowerCase()),
      );

    if (pick) usedIndices.add(pick.idx);
    const match = pick?.g;
    const systemHours = match?.hours ?? 0;
    const systemRate = match?.hourlyRate ?? null;
    const hoursDiff = Math.round((l.hours - systemHours) * 100) / 100;
    const rateDiff = systemRate != null ? Math.round((l.hourlyRate - systemRate) * 100) / 100 : l.hourlyRate;
    const lineSubtotalOk = match ? Math.abs(l.subtotal - match.subtotal) < 0.01 : false;
    const lineTotalWithVatOk = match ? Math.abs(l.totalWithVat - match.totalWithVat) < 0.01 : false;
    // FIN-11: сверяем ставку НДС (НалСт), если она указана в строке УПД
    const parsedLineVat = parseUpdVatRate(l.vatRate);
    const lineVatRateOk = parsedLineVat === null || parsedLineVat === matched.vatRate;
    const ok =
      Boolean(match) &&
      Math.abs(hoursDiff) < 0.01 &&
      Math.abs(rateDiff) < 0.01 &&
      lineSubtotalOk &&
      lineTotalWithVatOk &&
      lineVatRateOk;
    return {
      updLine: l,
      matchedDepartment: match?.departmentName ?? null,
      systemHours,
      systemRate,
      hoursDiff,
      rateDiff,
      ok,
    };
  });

  const hoursDiff = Math.round((upd.totalHours - matched.totalHours) * 100) / 100;
  const subtotalDiff = Math.round((upd.subtotal - matched.subtotal) * 100) / 100;
  const totalWithVatDiff = Math.round((upd.totalWithVat - matched.totalWithVat) * 100) / 100;
  const cleanExpectedInn = expectedBuyerInn ? expectedBuyerInn.replace(/\D/g, "") : "";
  const cleanUpdBuyerInn = upd.buyerInn ? upd.buyerInn.replace(/\D/g, "") : "";
  const buyerInnOk = !cleanExpectedInn || (Boolean(cleanUpdBuyerInn) && cleanExpectedInn === cleanUpdBuyerInn);
  const exact =
    buyerInnOk &&
    Math.abs(hoursDiff) < 0.01 &&
    Math.abs(subtotalDiff) < 0.01 &&
    Math.abs(totalWithVatDiff) < 0.01 &&
    usedIndices.size === matched.groupedLines.length &&
    lineChecks.every((c) => c.ok);

  return {
    upd,
    matchedAgency: matched.agencyName,
    systemHours: matched.totalHours,
    systemSubtotal: matched.subtotal,
    systemTotalWithVat: matched.totalWithVat,
    hoursDiff,
    subtotalDiff,
    totalWithVatDiff,
    buyerInnOk,
    status: exact ? "EXACT_MATCH" : "DISCREPANCY",
    lineChecks,
  };
}

/**
 * Генерирует CSV с UTF-8 BOM и разделителем «;» — открывается в Excel и грузится
 * в 1С без кракозябр и без ручной правки колонок.
 */
export function generateTimesheetCsvFor1C(rows: TimesheetDetailRow[]): string {
  const header = [
    "Дата",
    "Подразделение (ЦФО)",
    "Код ЦФО",
    "Агентство / Канал",
    "ИНН агентства",
    "ФИО работника",
    "Телефон",
    "Позиция",
    "Грейд",
    "Экстрастафф",
    "План, ч",
    "Факт, ч",
    "Опоздание, мин",
    "Ставка, ₽/ч",
    "Сумма без НДС, ₽",
    "НДС, %",
    "Сумма НДС, ₽",
    "Итого с НДС, ₽",
    "Комиссия платформы, %",
    "Комиссия платформы, ₽",
    "Оценка супервайзера",
    "Статус",
  ];

  const lines = [header.map(csvCell).join(";")];
  for (const r of rows) {
    lines.push(
      [
        fmtDateRu(r.date),
        r.departmentName,
        r.departmentCode ?? "",
        r.agencyName,
        r.agencyInn ?? "",
        r.workerName,
        r.workerPhone ?? "",
        r.positionName,
        r.gradeName ?? "",
        r.isUrgent ? "Да" : "Нет",
        String(r.plannedHours).replace(".", ","),
        String(r.actualHours).replace(".", ","),
        r.lateMinutes,
        String(r.hourlyRate).replace(".", ","),
        String(r.subtotal).replace(".", ","),
        r.vatRate,
        String(r.vatAmount).replace(".", ","),
        String(r.totalWithVat).replace(".", ","),
        String(r.commissionPct).replace(".", ","),
        String(r.commissionAmount).replace(".", ","),
        r.supervisorRating ?? "",
        r.outcome === "NO_SHOW" ? "Невыход" : r.confirmed ? "Подтверждено" : "Ожидает",
      ]
        .map(csvCell)
        .join(";"),
    );
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
