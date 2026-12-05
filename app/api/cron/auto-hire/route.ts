import { NextRequest, NextResponse } from "next/server";
import { runAutoHire } from "@/lib/domain/auto-hire";
import { verifyCronRequest } from "@/lib/cron-auth";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const result = await runAutoHire(new Date());
  return NextResponse.json(result);
}
