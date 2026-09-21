import { describe, it, expect } from "vitest";
import { seatsLeft, seatsLabelForWorker, plural } from "@/lib/domain/seats";

describe("места на смене", () => {
  it("соискателю показывает остаток", () => {
    expect(seatsLabelForWorker(2, 1)).toBe("Осталось 1 место");
    expect(seatsLabelForWorker(5, 0)).toBe("Осталось 5 мест");
    expect(seatsLabelForWorker(3, 1)).toBe("Осталось 2 места");
  });

  it("остаток не уходит в минус при перенаборе", () => {
    expect(seatsLeft(2, 3)).toBe(0);
  });

  it("склоняет по-русски", () => {
    expect(plural(1, "место", "места", "мест")).toBe("место");
    expect(plural(2, "место", "места", "мест")).toBe("места");
    expect(plural(5, "место", "места", "мест")).toBe("мест");
    expect(plural(11, "место", "места", "мест")).toBe("мест");
    expect(plural(21, "место", "места", "мест")).toBe("место");
  });
});
