import { NextResponse } from "next/server";
import { appOrigin } from "@/lib/app-url";

/**
 * Проверка CSRF / same-origin для изменяющих JSON API-роутов
 * (особенно критично при SameSite=None cookie в Mini Apps):
 * 1) Требует `Content-Type: application/json` (блокирует simple cross-site form/text POST)
 * 2) При наличии заголовка `Origin` сверяет его с каноническим `APP_URL` (или host запроса)
 * 3) Блокирует `Sec-Fetch-Site: cross-site`
 */
export function verifySameOriginJson(req: Request): NextResponse | null {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!ct.includes("application/json")) {
    return NextResponse.json(
      { error: "Требуется Content-Type: application/json" },
      { status: 415 },
    );
  }

  const fetchSite = (req.headers.get("sec-fetch-site") ?? "").toLowerCase();
  if (fetchSite === "cross-site") {
    return NextResponse.json({ error: "Cross-site запросы запрещены" }, { status: 403 });
  }

  const origin = req.headers.get("origin");
  if (origin) {
    const allowed = new Set<string>([appOrigin().toLowerCase()]);
    try {
      allowed.add(new URL(req.url).origin.toLowerCase());
    } catch {
      // ignore invalid req.url
    }
    if (!allowed.has(origin.toLowerCase())) {
      return NextResponse.json({ error: "Недопустимый Origin" }, { status: 403 });
    }
  }

  return null;
}
