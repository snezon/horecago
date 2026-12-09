import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { suggestRussianAddresses } from "@/lib/domain/geo";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * GET /api/suggest/address?q=...&city=...
 * Подсказка адреса проживания / объекта с координатами (DaData РФ → офлайн-справочник).
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ addresses: [], error: "Unauthorized" }, { status: 401 });
  }

  const rl = checkRateLimit({
    key: `suggest-addr:${user.id}`,
    windowMs: 60_000,
    max: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json({ addresses: [], error: "Too many requests" }, { status: 429 });
  }

  const query = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 120);
  const city = (req.nextUrl.searchParams.get("city") ?? "").trim().slice(0, 80) || undefined;
  const result = await suggestRussianAddresses(query, city, 6);

  return NextResponse.json(result);
}
