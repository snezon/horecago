import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { suggestMetro } from "@/lib/dadata";
import { searchStationsOffline } from "@/lib/domain/metro";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Подсказка станций для формы профиля.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ stations: [] }, { status: 401 });

  const query = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  const city = (req.nextUrl.searchParams.get("city") ?? "").trim().slice(0, 80);
  if (!query) return NextResponse.json({ stations: [] });

  const rl = checkRateLimit({
    key: `suggest-metro:${user.id}`,
    windowMs: 60_000,
    max: 60,
  });
  const fromDadata = rl.allowed && query.length >= 2 ? await suggestMetro(city, query) : null;
  if (fromDadata && fromDadata.length > 0) {
    return NextResponse.json({ stations: fromDadata, source: "dadata" });
  }
  const offline = searchStationsOffline(city, query).map((s) => ({
    name: s.name,
    line: s.line,
    color: s.color,
    city,
  }));
  return NextResponse.json({ stations: offline, source: "offline" });
}
