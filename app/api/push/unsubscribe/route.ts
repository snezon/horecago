import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { safeParseJson } from "@/lib/validation/primitives";

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = await safeParseJson<{ endpoint?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const endpoint = String(parsed.data?.endpoint ?? "");
  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { endpoint, userId: user.id },
    });
  }
  return NextResponse.json({ ok: true });
}
