import type { MetadataRoute } from "next";

const SITE_URL = "https://horecago.tech";

const PRIVATE_PATHS = [
  "/admin",
  "/admin/",
  "/hr",
  "/hr/",
  "/agency",
  "/agency/",
  "/api/",
  "/profile",
  "/finance",
  "/my-shifts",
  "/applications",
  "/notifications",
  "/onboarding",
  "/join",
  "/auth",
  "/miniapp",
  "/demo",
  "/workers",
  "/worker/",
];

const PUBLIC_PATHS = ["/", "/for-hotels", "/for-workers", "/feed", "/shift/", "/privacy", "/llms.txt", "/llms-full.txt"];

const AI_CRAWLERS = [
  "OAI-SearchBot",
  "GPTBot",
  "ChatGPT-User",
  "PerplexityBot",
  "ClaudeBot",
  "Claude-Web",
  "Anthropic-AI",
  "Google-Extended",
  "Googlebot",
  "Bingbot",
  "Yandex",
  "YandexBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: PUBLIC_PATHS,
        disallow: PRIVATE_PATHS,
      })),
      {
        userAgent: "*",
        allow: PUBLIC_PATHS,
        disallow: PRIVATE_PATHS,
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
