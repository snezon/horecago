import { describe, it, expect } from "vitest";
import { computeRating, formatRating } from "@/lib/domain/rating";

describe("computeRating", () => {
  it("без отзывов даёт пятёрку", () => {
    // Требование владельца продукта: новый человек не должен начинать со дна.
    expect(computeRating(0, 0)).toBe(5);
  });

  it("одна двойка опускает до 4,25, а не до двойки", () => {
    expect(computeRating(2, 1)).toBeCloseTo(4.25, 2);
  });

  it("три двойки опускают до 3,5", () => {
    expect(computeRating(6, 3)).toBeCloseTo(3.5, 2);
  });

  it("десять двоек опускают ниже трёх", () => {
    expect(computeRating(20, 10)).toBeCloseTo(2.69, 2);
  });

  it("сплошные пятёрки остаются пятёркой", () => {
    expect(computeRating(50, 10)).toBe(5);
  });

  it("невыход опускает рейтинг как единица", () => {
    // Самый тяжёлый проступок в этом рынке обязан оставлять след в рейтинге.
    expect(computeRating(0, 0, 1)).toBe(4);
    expect(computeRating(0, 0, 3)).toBe(3);
  });

  it("невыходы складываются с оценками", () => {
    expect(computeRating(6, 3, 3)).toBeCloseTo(2.67, 2);
  });
});

describe("formatRating", () => {
  it("печатает с одним знаком и запятой", () => {
    expect(formatRating(4.25)).toBe("4,3");
    expect(formatRating(5)).toBe("5,0");
  });
});
