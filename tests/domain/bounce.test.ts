import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { parseBounce } from "@/lib/domain/bounce";
import { explainBounce } from "@/lib/domain/bounce-reason";

const real = readFileSync(
  join(process.cwd(), "tests/fixtures/bounce-cosmos.eml"),
  "utf-8",
);

const noSuchUser = [
  "From: Mail Delivery System <Mailer-Daemon@timeweb.ru>",
  "X-Failed-Recipients: ivanov@example.ru",
  "References: <abc-123@horecago.tech>",
  "Subject: Mail delivery failed: returning message to sender",
  "",
  "Action: failed",
  "Final-Recipient: rfc822;ivanov@example.ru",
  "Remote-MTA: dns; mx.example.ru",
  "Diagnostic-Code: smtp; 550 5.1.1 <ivanov@example.ru>: Recipient address rejected: User unknown",
].join("\n");

const delayed = [
  "From: Mail Delivery System <Mailer-Daemon@timeweb.ru>",
  "X-Failed-Recipients: petrov@example.ru",
  "References: <def-456@horecago.tech>",
  "",
  "Action: delayed",
  "Diagnostic-Code: smtp; 451 4.7.1 Greylisted, try again later",
].join("\n");

describe("parseBounce", () => {
  it("разбирает настоящий отказ от корпоративной почты", () => {
    const b = parseBounce(real);
    expect(b).not.toBeNull();
    expect(b!.recipient).toBe("sleonov@cosmosgroup.ru");
    expect(b!.messageId).toBe("<e8c644b3-0375-59cb-90aa-99263ce6b48c@horecago.tech>");
    expect(b!.code).toBe("5.7.1");
    expect(b!.remoteMta).toBe("nmail.cosmosgroup.ru");
    expect(b!.diagnostic).toContain("blocked due to security reason");
  });

  it("берёт код из Diagnostic-Code, а не из общего Status", () => {
    // В живом отчёте Status: 5.0.0, а настоящая причина — 5.7.1.
    expect(parseBounce(real)!.code).not.toBe("5.0.0");
  });

  it("разбирает «нет такого адреса»", () => {
    const b = parseBounce(noSuchUser);
    expect(b!.code).toBe("5.1.1");
    expect(b!.recipient).toBe("ivanov@example.ru");
  });

  it("обычное письмо отказом не считает", () => {
    expect(parseBounce("From: a@b.ru\nSubject: Привет\n\nКак дела?")).toBeNull();
  });
});

describe("explainBounce", () => {
  it("блокировку по правилам безопасности называет своими словами", () => {
    const text = explainBounce("5.7.1", "550 5.7.1 This message is blocked due to security reason");
    expect(text).toContain("заблокировал");
  });

  it("несуществующий адрес называет несуществующим", () => {
    const text = explainBounce("5.1.1", "550 5.1.1 User unknown");
    expect(text).toContain("не существует");
  });

  it("переполненный ящик узнаёт по тексту", () => {
    expect(explainBounce("5.2.2", "552 mailbox full")).toContain("переполнен");
  });

  it("временный отказ отказом не считает", () => {
    // 4.x — письмо ещё в пути, объявлять его недоставленным рано.
    expect(explainBounce("4.7.1", "451 4.7.1 Greylisted")).toBeNull();
    expect(parseBounce(delayed)).toBeNull();
  });

  it("незнакомый код не выдумывает причину", () => {
    expect(explainBounce("5.9.9", "550 что-то своё")).toContain("отклонил");
  });
});
