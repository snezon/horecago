import { NextRequest, NextResponse } from "next/server";
import { publishDueReviews } from "@/lib/domain/reviews";
import { verifyCronRequest } from "@/lib/cron-auth";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const published = await publishDueReviews(new Date());
  return NextResponse.json({ published });
}
