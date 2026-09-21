import { describe, it, expect } from "vitest";
import { tasksFor } from "@/lib/data/position-tasks";

describe("tasksFor", () => {
  it("на известную должность даёт несколько строк задач", () => {
    const text = tasksFor("Официант");
    expect(text.length).toBeGreaterThan(0);
    expect(text.split("\n").length).toBeGreaterThanOrEqual(3);
  });

  it("у ресепшн и администратора задачи разные", () => {
    expect(tasksFor("Ресепшн")).not.toBe(tasksFor("Администратор"));
  });

  it("на незнакомую должность молчит, а не выдумывает", () => {
    expect(tasksFor("Космонавт")).toBe("");
  });
});
