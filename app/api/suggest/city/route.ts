import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { suggestCity } from "@/lib/dadata";
import { searchCities } from "@/lib/data/cities-ru";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Подсказка города: DaData, а при её молчании — свой список городов РФ.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);

  if (!user || query.length < 2) {
    return NextResponse.json({ cities: searchCities(query, 10), source: "offline" });
  }

  const rl = checkRateLimit({
    key: `suggest-city:${user.id}`,
    windowMs: 60_000,
    max: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json({ cities: searchCities(query, 10), source: "offline" });
  }

  const fromDadata = await suggestCity(query);
  if (fromDadata && fromDadata.length > 0) {
    return NextResponse.json({ cities: fromDadata, source: "dadata" });
  }
  return NextResponse.json({ cities: searchCities(query, 10), source: "offline" });
}
