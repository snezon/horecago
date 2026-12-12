import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import {
  buildFaqJsonLd,
  buildJobPostingJsonLd,
  buildOrganizationJsonLd,
  buildSoftwareAppJsonLd,
  safeJsonLd,
} from "@/lib/seo";

describe("GEO & SEO foundation (robots, llms.txt, Schema.org JSON-LD)", () => {
  it("allows AI search bots on public pages and blocks private dashboards", () => {
    const cfg = robots();
    expect(cfg.sitemap).toBe("https://horecago.tech/sitemap.xml");
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules];
    const agents = rules.map((r) => r.userAgent);
    expect(agents).toContain("OAI-SearchBot");
    expect(agents).toContain("PerplexityBot");
    expect(agents).toContain("YandexBot");
    const first = rules[0]!;
    expect(first.disallow).toContain("/admin");
    expect(first.disallow).toContain("/hr");
    expect(first.allow).toContain("/for-hotels");
    expect(first.allow).toContain("/for-workers");
  });

  it("provides llms.txt and llms-full.txt in public/", () => {
    const llms = fs.readFileSync(path.join(process.cwd(), "public/llms.txt"), "utf8");
    const full = fs.readFileSync(path.join(process.cwd(), "public/llms-full.txt"), "utf8");
    expect(llms).toContain("https://horecago.tech/for-hotels");
    expect(llms).toContain("https://horecago.tech/for-workers");
    expect(full).toContain("Jump.Finance");
    expect(full).toContain("5.03");
  });

  it("builds valid Organization, SoftwareApplication, FAQPage and JobPosting JSON-LD", () => {
    const org = buildOrganizationJsonLd();
    expect(org["@type"]).toBe("Organization");
    expect(org.alternateName).toContain("HorecaGo");

    const app = buildSoftwareAppJsonLd();
    expect(app["@type"]).toBe("SoftwareApplication");

    const faq = buildFaqJsonLd([{ question: "Q1?", answer: "A1" }]);
    expect(faq["@type"]).toBe("FAQPage");
    expect(faq.mainEntity).toHaveLength(1);

    const job = buildJobPostingJsonLd({
      id: "sh-1",
      title: "Официант на завтрак",
      description: "Шведский стол",
      positionName: "Официант",
      employerName: "Отель Тест",
      city: "Москва",
      address: "Тверская 1",
      netPaymentRub: 3600,
      shiftStart: new Date("2026-12-15T06:00:00Z"),
      shiftEnd: new Date("2026-12-15T14:00:00Z"),
      createdAt: new Date("2026-12-12T10:00:00Z"),
    });
    expect(job["@type"]).toBe("JobPosting");
    expect(job.baseSalary?.value.value).toBe(3600);
    expect(safeJsonLd({ x: "<script>" })).not.toContain("<script>");
  });
});
