import { NextRequest, NextResponse } from "next/server";
import { syncBounces } from "@/lib/domain/bounce-sync";
import { verifyCronRequest } from "@/lib/cron-auth";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const applied = await syncBounces(new Date());
  return NextResponse.json({ applied });
}
