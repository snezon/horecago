import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { suggestRussianAddresses } from "@/lib/domain/geo";

/**
 * GET /api/suggest/address?q=...&city=...
 * Подсказка адреса проживания / объекта с координатами (DaData → Nominatim → офлайн).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ addresses: [], error: "Unauthorized" }, { status: 401 });
  }

  const query = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const city = (req.nextUrl.searchParams.get("city") ?? "").trim() || undefined;
  const result = await suggestRussianAddresses(query, city, 6);

  return NextResponse.json(result);
}
