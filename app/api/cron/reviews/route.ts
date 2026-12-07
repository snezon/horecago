import { NextRequest } from "next/server";
import { publishDueReviews } from "@/lib/domain/reviews";
import { verifyCronRequest } from "@/lib/cron-auth";
import { runCronTask } from "@/lib/cron-runner";

export async function POST(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  return runCronTask("reviews", async () => {
    const published = await publishDueReviews(new Date());
    return { published };
  });
}
