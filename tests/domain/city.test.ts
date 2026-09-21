import { describe, it, expect } from "vitest";
import { cityKeyOf, cityFromAddress } from "@/lib/domain/city";

describe("cityKeyOf", () => {
  it("регистр не важен", () => {
    expect(cityKeyOf("Москва")).toBe(cityKeyOf("москва"));
    expect(cityKeyOf("МОСКВА")).toBe("москва");
  });

  it("ё и е — один город", () => {
    // Орёл и Орел пишут по-разному, а город один.
    expect(cityKeyOf("Орёл")).toBe(cityKeyOf("Орел"));
  });

  it("приставки «г.» и «пос.» отбрасывает", () => {
    expect(cityKeyOf("г. Клин")).toBe("клин");
    expect(cityKeyOf("город Клин")).toBe("клин");
    expect(cityKeyOf("пос. Зеленый")).toBe("зеленый");
  });

  it("пусто — ничего", () => {
    expect(cityKeyOf("")).toBeNull();
    expect(cityKeyOf("   ")).toBeNull();
    expect(cityKeyOf(null)).toBeNull();
  });
});

describe("cityFromAddress", () => {
  it("берёт город из начала адреса", () => {
    expect(cityFromAddress("Москва, ул. Тверская, 9")).toBe("Москва");
    expect(cityFromAddress("Клин, отель Cosmos")).toBe("Клин");
  });

  it("улицу за город не принимает", () => {
    expect(cityFromAddress("ул. Тверская, 9")).toBeNull();
    expect(cityFromAddress("Пресненская наб., 12")).toBeNull();
  });

  it("пустой адрес — ничего", () => {
    expect(cityFromAddress("")).toBeNull();
  });
});
