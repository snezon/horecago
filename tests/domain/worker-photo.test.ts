import { describe, it, expect } from "vitest";
import { isAllowedPhoto } from "@/lib/domain/worker-photo";

describe("isAllowedPhoto", () => {
  it("пропускает обычные форматы фотографий", () => {
    for (const name of ["я.jpg", "фото.JPEG", "selfie.png", "снимок.heic", "p.webp"]) {
      expect(isAllowedPhoto(name)).toBe(true);
    }
  });

  it("документы и исполняемое фотографией не считает", () => {
    // Список разрешённого, а не запрещённого: новый опасный формат иначе
    // попадает внутрь сам собой.
    for (const name of ["резюме.pdf", "скрипт.sh", "архив.zip", "безрасширения"]) {
      expect(isAllowedPhoto(name)).toBe(false);
    }
  });
});
