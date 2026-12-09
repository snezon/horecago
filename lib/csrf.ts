import { NextResponse } from "next/server";
import { appOrigin } from "@/lib/app-url";

function allowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();
  const primary = appOrigin().toLowerCase();
  allowed.add(primary);
  try {
    const u = new URL(primary);
    if (u.hostname.startsWith("www.")) {
      allowed.add(`${u.protocol}//${u.hostname.slice(4)}${u.port ? `:${u.port}` : ""}`);
    } else if (u.hostname !== "localhost" && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
      allowed.add(`${u.protocol}//www.${u.hostname}${u.port ? `:${u.port}` : ""}`);
    }
  } catch {
    // ignore
  }
  try {
    allowed.add(new URL(req.url).origin.toLowerCase());
  } catch {
    // ignore invalid req.url
  }
  return allowed;
}

/**
 * Fail-closed CSRF / same-origin проверка для любых изменяющих POST/PUT/DELETE-роутов
 * (критично при глобальной SameSite=None cookie для Mini Apps).
 *
 * 1) Запрещает `Sec-Fetch-Site: cross-site`.
 * 2) Проверяет `Origin`, затем `Referer` по белому списку доменов.
 * 3) Если ни `Origin`, ни `Referer` не переданы — пропускает только при явном `Sec-Fetch-Site: same-origin`
 *    (fail-closed против кросс-сайтовых форм с `referrer-policy: no-referrer` / stripped Origin).
 */
export function verifySameOriginRequest(req: Request): NextResponse | null {
  const fetchSite = (req.headers.get("sec-fetch-site") ?? "").toLowerCase();
  if (fetchSite === "cross-site") {
    return NextResponse.json({ error: "Cross-site запросы запрещены" }, { status: 403 });
  }

  const allowed = allowedOrigins(req);
  const origin = req.headers.get("origin");
  if (origin) {
    if (origin.toLowerCase() === "null" || !allowed.has(origin.toLowerCase())) {
      return NextResponse.json({ error: "Недопустимый Origin" }, { status: 403 });
    }
    return null;
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin.toLowerCase();
      if (!allowed.has(refOrigin)) {
        return NextResponse.json({ error: "Недопустимый Referer" }, { status: 403 });
      }
      return null;
    } catch {
      return NextResponse.json({ error: "Недопустимый Referer" }, { status: 403 });
    }
  }

  if (fetchSite === "same-origin") {
    return null;
  }

  return NextResponse.json({ error: "Отсутствует заголовок Origin / Referer" }, { status: 403 });
}

/**
 * Проверка CSRF / same-origin для изменяющих JSON API-роутов:
 * требует `Content-Type: application/json` + fail-closed same-origin проверку.
 */
export function verifySameOriginJson(req: Request): NextResponse | null {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!ct.includes("application/json")) {
    return NextResponse.json(
      { error: "Требуется Content-Type: application/json" },
      { status: 415 },
    );
  }
  return verifySameOriginRequest(req);
}
