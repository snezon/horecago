import { NextRequest, NextResponse } from "next/server";
import { switchActiveWorkspace } from "@/lib/auth";
import { verifySameOriginJson } from "@/lib/csrf";

/**
 * POST /api/workspace/switch
 * Переключает активное рабочее пространство в сессии (отель, агентство или личный кабинет).
 */
export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginJson(req);
  if (csrfDenied) return csrfDenied;

  let body: { orgId?: string | null };
  try {
    body = (await req.json()) as { orgId?: string | null };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const orgId =
    body.orgId === null || body.orgId === "" || body.orgId === "PERSONAL"
      ? null
      : String(body.orgId);

  const result = await switchActiveWorkspace(orgId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || "FORBIDDEN" },
      { status: result.error === "UNAUTHORIZED" ? 401 : 403 },
    );
  }

  return NextResponse.json({ ok: true, redirectTo: result.redirectTo });
}
