import { describe, it, expect } from "vitest";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";

describe("isAllowedShiftFile", () => {
  it("пропускает pdf, документы и картинки", () => {
    for (const name of ["схема.pdf", "инструкция.docx", "как-найти.jpg", "вход.PNG"]) {
      expect(isAllowedShiftFile(name)).toBe(true);
    }
  });

  it("не пропускает исполняемое и архивы", () => {
    for (const name of ["вирус.exe", "скрипт.sh", "архив.zip", "без-расширения"]) {
      expect(isAllowedShiftFile(name)).toBe(false);
    }
  });

  it("точка в начале имени за расширение не считается", () => {
    expect(isAllowedShiftFile(".pdf")).toBe(false);
  });
});
