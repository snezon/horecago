import { NextRequest } from "next/server";
import { runAutoHire } from "@/lib/domain/auto-hire";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("auto-hire", () => runAutoHire(new Date()));
}
