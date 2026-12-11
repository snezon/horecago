import { describe, it, expect } from "vitest";
import zlib from "zlib";
import {
  generateUpdXml503,
  parseUpdXml,
  decodeDiadocBuffer,
  extractUpdXmlsFromUpload,
  reconcileUpdWithTimesheet,
  generateTimesheetCsvFor1C,
} from "@/lib/domain/diadoc-upd";
import type { AgencyTimesheetSummary, TimesheetDetailRow } from "@/lib/domain/vms";

const sampleSummary: AgencyTimesheetSummary = {
  agencyId: "ag_ancor",
  agencyName: "АНКОР Кадровые решения",
  agencyLegalName: 'Общество с ограниченной ответственностью "АНКОР Кадровые решения"',
  agencyInn: "7725683815",
  agencyKpp: "775050001",
  agencyEdoId: "2BM-7725683815-2013022203394478500900000000000",
  agencyAddress: null,
  contractNumber: "ProjTeams-483-26/MSK",
  contractDate: "01.06.2026",
  vatRate: 22,
  commissionPct: 3,
  paymentDays: 14,
  shiftsCount: 42,
  totalHours: 476,
  subtotal: 323680,
  vatAmount: 71209.6,
  totalWithVat: 394889.6,
  commissionAmount: 9710.4,
  groupedLines: [
    {
      departmentName: "ИЗЛС.Ресторан КСК Fedelta",
      serviceName: "Услуги по приготовлению пищи",
      hourlyRate: 680,
      hours: 154,
      subtotal: 104720,
      vatAmount: 23038.4,
      totalWithVat: 127758.4,
    },
    {
      departmentName: "ИЗЛС.Ресторан Форрест",
      serviceName: "Услуги по приготовлению пищи",
      hourlyRate: 680,
      hours: 132,
      subtotal: 89760,
      vatAmount: 19747.2,
      totalWithVat: 109507.2,
    },
    {
      departmentName: "ИЗЛС.Ресторан Эмеральд",
      serviceName: "Услуги по приготовлению пищи",
      hourlyRate: 680,
      hours: 168,
      subtotal: 114240,
      vatAmount: 25132.8,
      totalWithVat: 139372.8,
    },
    {
      departmentName: "ИЗЛС.Служба банкетов",
      serviceName: "Услуги по приготовлению пищи",
      hourlyRate: 680,
      hours: 22,
      subtotal: 14960,
      vatAmount: 3291.2,
      totalWithVat: 18251.2,
    },
  ],
};

describe("diadoc UPD XML 5.03 & 1C export", () => {
  it("генерирует валидный УПД XML 5.03 в Windows-1251 и сверяет его копейка в копейку", () => {
    const upd = generateUpdXml503({
      docNumber: "6444",
      docDate: new Date("2026-10-15T12:00:00Z"),
      periodFrom: new Date("2026-10-01T00:00:00Z"),
      periodTo: new Date("2026-10-15T23:59:59Z"),
      buyer: {
        legalName: 'Общество с ограниченной ответственностью "Космос Отель Менеджмент"',
        inn: "5020087545",
        kpp: "502045001",
        edoId: "2BM-5020087545-502001001-202007290851577739861",
      },
      summary: sampleSummary,
    });

    expect(upd.filename).toMatch(/^ON_NSCHFDOPPR_.*\.xml$/);
    expect(upd.xml).toContain('ВерсФорм="5.03"');
    expect(upd.xml).toContain('КНД="1115131"');
    expect(upd.xml).toContain('ОКЕИ_Тов="356"');
    expect(upd.xml).toContain('НалСт="22%"');

    // Круговая проверка: декодируем Windows-1251 буфер → парсим → сверяем с табелем
    const decoded = decodeDiadocBuffer(upd.buffer);
    const parsed = parseUpdXml(decoded);
    expect(parsed.docNumber).toBe("6444");
    expect(parsed.sellerInn).toBe("7725683815");
    expect(parsed.lines).toHaveLength(4);
    expect(parsed.totalHours).toBe(476);
    expect(parsed.totalWithVat).toBe(394889.6);

    const rec = reconcileUpdWithTimesheet(parsed, [sampleSummary]);
    expect(rec.status).toBe("EXACT_MATCH");
    expect(rec.hoursDiff).toBe(0);
    expect(rec.subtotalDiff).toBe(0);
  });

  it("ловит приписку часов и завышенную ставку при сверке входящего УПД", () => {
    const inflated: AgencyTimesheetSummary = {
      ...sampleSummary,
      totalHours: 486,
      subtotal: 330480,
      groupedLines: sampleSummary.groupedLines.map((l, i) =>
        i === 0 ? { ...l, hours: 164, subtotal: 111520 } : l,
      ),
    };
    const upd = generateUpdXml503({
      docNumber: "6445",
      docDate: new Date("2026-10-15T12:00:00Z"),
      periodFrom: new Date("2026-10-01T00:00:00Z"),
      periodTo: new Date("2026-10-15T23:59:59Z"),
      buyer: { legalName: "ООО Космос", inn: "5020087545" },
      summary: inflated,
    });
    const parsed = parseUpdXml(decodeDiadocBuffer(upd.buffer));
    const rec = reconcileUpdWithTimesheet(parsed, [sampleSummary]);
    expect(rec.status).toBe("DISCREPANCY");
    expect(rec.hoursDiff).toBe(10);
    expect(rec.lineChecks[0]!.ok).toBe(false);
    expect(rec.lineChecks[0]!.hoursDiff).toBe(10);
  });

  it("формирует CSV для 1С с UTF-8 BOM и точкой с запятой", () => {
    const row: TimesheetDetailRow = {
      applicationId: "a1",
      shiftId: "s1",
      date: new Date("2026-10-10T09:00:00Z"),
      departmentName: "ИЗЛС.Ресторан Форрест",
      departmentCode: "CFO-02",
      positionName: "Повар",
      serviceName: "Услуги по приготовлению пищи",
      gradeName: "G2",
      isUrgent: false,
      agencyId: "ag1",
      agencyName: "АНКОР",
      agencyInn: "7725683815",
      workerId: "w1",
      workerName: "Иван Смирнов",
      workerPhone: "+79991112233",
      plannedHours: 11,
      actualHours: 10.5,
      lateMinutes: 30,
      hourlyRate: 680,
      subtotal: 7140,
      vatRate: 22,
      vatAmount: 1570.8,
      totalWithVat: 8710.8,
      commissionPct: 3,
      commissionAmount: 214.2,
      supervisorRating: 5,
      confirmed: true,
      outcome: "SHOWED",
      payoutChannel: "AGENCY",
    };
    const csv = generateTimesheetCsvFor1C([row]);
    expect(csv.startsWith("\uFEFFДата;Подразделение (ЦФО);")).toBe(true);
    expect(csv).toContain("ИЗЛС.Ресторан Форрест");
    expect(csv).toContain("10,5");
    expect(csv).toContain("214,2");
  });

  it("распаковывает ZIP-архив из Диадока (с PDF, .sgn и служебными XML) и находит основной УПД", () => {
    function buildZip(entries: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
      const localParts: Buffer[] = [];
      const centralParts: Buffer[] = [];
      let offset = 0;

      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, "utf-8");
        const compMethod = entry.deflate ? 8 : 0;
        const payload = entry.deflate ? zlib.deflateRawSync(entry.data) : entry.data;

        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(compMethod, 8);
        lh.writeUInt32LE(payload.length, 18);
        lh.writeUInt32LE(entry.data.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        localParts.push(lh, nameBuf, payload);

        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(compMethod, 10);
        ch.writeUInt32LE(payload.length, 20);
        ch.writeUInt32LE(entry.data.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt32LE(offset, 42);
        centralParts.push(ch, nameBuf);

        offset += lh.length + nameBuf.length + payload.length;
      }

      const centralDir = Buffer.concat(centralParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(centralDir.length, 12);
      eocd.writeUInt32LE(offset, 16);

      return Buffer.concat([...localParts, centralDir, eocd]);
    }

    const upd = generateUpdXml503({
      docNumber: "7001",
      docDate: new Date("2026-12-10T12:00:00Z"),
      periodFrom: new Date("2026-12-01T00:00:00Z"),
      periodTo: new Date("2026-12-15T23:59:59Z"),
      buyer: { legalName: "ООО Отель", inn: "5020087545" },
      summary: sampleSummary,
    });

    const zipBuf = buildZip([
      { name: "print_form.pdf", data: Buffer.from("%PDF-1.4 fake"), deflate: true },
      { name: "signature.sgn", data: Buffer.from("SIGDATA"), deflate: false },
      {
        name: "DP_IZVPOL_receipt.xml",
        data: Buffer.from('<?xml version="1.0" encoding="utf-8"?><Файл><ИзвПолуч/></Файл>'),
        deflate: true,
      },
      { name: `folder/${upd.filename}`, data: upd.buffer, deflate: true },
    ]);

    const extracted = extractUpdXmlsFromUpload(zipBuf, "diadoc_pack.zip");
    expect(extracted.isArchive).toBe(true);
    // Должны извлечься только XML-файлы, причём ON_NSCHFDOPPR — первым
    expect(extracted.files).toHaveLength(2);
    expect(extracted.files[0]!.fileName).toBe(upd.filename);

    const parsedWithLines = extracted.files
      .map((f) => parseUpdXml(f.xml))
      .filter((u) => u.lines.length > 0);
    expect(parsedWithLines).toHaveLength(1);

    const rec = reconcileUpdWithTimesheet(parsedWithLines[0]!, [sampleSummary], "5020087545");
    expect(rec.status).toBe("EXACT_MATCH");
    expect(rec.hoursDiff).toBe(0);
  });
});
