import { NextRequest } from "next/server";
import { syncBounces } from "@/lib/domain/bounce-sync";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("bounces", async () => {
    const applied = await syncBounces(new Date());
    return { applied };
  });
}
