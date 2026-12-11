import { NextRequest } from "next/server";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";
import { runTbankStatementSync } from "@/lib/domain/tbank-api";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("tbank-sync", () => runTbankStatementSync(new Date()));
}
