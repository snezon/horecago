import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { suggestCity } from "@/lib/dadata";
import { searchCities } from "@/lib/data/cities-ru";

/**
 * Подсказка города: DaData, а при её молчании — свой список городов РФ.
 *
 * Без входа отдаём только свой справочник: поиск подработки на главной нужен
 * и незалогиненному, а пускать анонимов в DaData значит отдать ей квоту на
 * растерзание — у нас её 10 000 запросов в сутки на всех.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim();

  if (!user) {
    return NextResponse.json({ cities: searchCities(query, 10), source: "offline" });
  }

  const fromDadata = query ? await suggestCity(query) : null;
  if (fromDadata && fromDadata.length > 0) {
    return NextResponse.json({ cities: fromDadata, source: "dadata" });
  }
  return NextResponse.json({ cities: searchCities(query, 10), source: "offline" });
}
