import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import {
  decodeDiadocBuffer,
  parseUpdXml,
  reconcileUpdWithTimesheet,
} from "@/lib/domain/diadoc-upd";
import { safeParseFormData } from "@/lib/validation/primitives";
import { checkRateLimit } from "@/lib/rate-limit";
import { mskMonthBounds, parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";

export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (user.role !== "HR") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rl = checkRateLimit({
    key: `reconcile-upd:${ctx.org.id}`,
    windowMs: 10 * 60_000,
    max: 30,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много загрузок УПД. Попробуйте через несколько минут." },
      { status: 429 },
    );
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const formData = parsedForm.formData;
  const file = formData.get("file");
  const fromStr = String(formData.get("from") ?? "");
  const toStr = String(formData.get("to") ?? "");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Приложите XML-файл УПД из Диадока (ON_NSCHFDOPPR_*.xml)" }, { status: 400 });
  }
  if (file.size === 0 || file.size > 10 * 1024 * 1024) {
    return NextResponse.json({ error: "XML-файл УПД не должен превышать 10 МБ" }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const xml = decodeDiadocBuffer(buf);
  const upd = parseUpdXml(xml);

  if (upd.lines.length === 0) {
    return NextResponse.json(
      { error: "Не удалось найти строки <СведТов> в XML. Загрузите основной файл УПД ON_NSCHFDOPPR_*.xml." },
      { status: 400 },
    );
  }

  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const from = parseMskDateStart(fromStr) ?? monthBounds.start;
  const to = parseMskDateEnd(toStr) ?? monthBounds.end;

  const ts = await buildHotelTimesheet({ orgId: ctx.org.id, from, to });
  const result = reconcileUpdWithTimesheet(upd, ts.byAgency, ctx.org.inn);

  return NextResponse.json(result);
}
