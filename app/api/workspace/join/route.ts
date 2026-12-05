import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, switchActiveWorkspace } from "@/lib/auth";
import { requestJoinByCode } from "@/lib/domain/workspace";

/**
 * POST /api/workspace/join
 * Подача заявки на вступление в организацию по короткому коду (`COSMOS-4821`).
 * Если пользователь уже состоит в этой организации — сразу переключает сессию в неё.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Необходима авторизация" }, { status: 401 });
  }

  let body: { code?: string; note?: string };
  try {
    body = (await req.json()) as { code?: string; note?: string };
  } catch {
    return NextResponse.json({ error: "Неверный формат запроса" }, { status: 400 });
  }

  const code = String(body.code ?? "").trim();
  const note = typeof body.note === "string" ? body.note.trim() : null;

  const res = await requestJoinByCode({ userId: user.id, code, note });
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.message }, { status: 404 });
  }

  if (res.status === "ALREADY_MEMBER" && res.orgId) {
    const sw = await switchActiveWorkspace(res.orgId);
    return NextResponse.json({
      ok: true,
      status: res.status,
      message: res.message,
      redirectTo: sw.redirectTo,
    });
  }

  return NextResponse.json({
    ok: true,
    status: res.status,
    orgName: res.orgName,
    message: res.message,
  });
}
