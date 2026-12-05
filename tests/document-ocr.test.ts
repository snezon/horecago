import { describe, it, expect } from "vitest";
import { parseRussianDocumentText } from "@/lib/domain/document-ocr";

describe("Russian Passport (MRZ + text) and MedBook OCR parser", () => {
  it("parses Russian internal passport MRZ and series/number", () => {
    const sample = `
      РОССИЙСКАЯ ФЕДЕРАЦИЯ
      ПАСПОРТ ГРАЖДАНИНА
      45 12 654321
      PNRUSIVANOV<<ALEKSEQ<SERGEEVI3<<<<<<<<<<<<<<
      4516543210RUS9405121M20010152<<<<<<<<<<<<<
    `;
    const parsed = parseRussianDocumentText(sample, "PASSPORT");
    expect(parsed.docType).toBe("PASSPORT");
    expect(parsed.passportSeries).toBe("4512");
    expect(parsed.passportNumber).toBe("654321");
    expect(parsed.birthDate).toBe("1994-05-12");
    expect(parsed.fullName).toBe("Иванов Алексей Сергеевич");
  });

  it("parses MedBook (ЛМК) number, expiry date, and owner name", () => {
    const sample = `
      ЛИЧНАЯ МЕДИЦИНСКАЯ КНИЖКА
      № 77294012
      Фамилия: Соколова
      Имя: Екатерина
      Отчество: Андреевна
      Аттестация действительна до 15.09.2027
    `;
    const parsed = parseRussianDocumentText(sample, "MED_BOOK");
    expect(parsed.docType).toBe("MED_BOOK");
    expect(parsed.medBookNumber).toBe("77294012");
    expect(parsed.medBookExpiresAt).toBe("2027-09-15");
    expect(parsed.fullName).toBe("Соколова Екатерина Андреевна");
  });

  it("extracts registration address from passport registration page", () => {
    const sample = `
      ЗАРЕГИСТРИРОВАН
      г. Москва, ул. Ярославская, д. 10, кв. 45
    `;
    const parsed = parseRussianDocumentText(sample, "PASSPORT");
    expect(parsed.homeAddress).toContain("Москва");
    expect(parsed.homeAddress).toContain("Ярославская");
  });
});
