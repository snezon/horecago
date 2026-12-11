import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { getHotelContext } from "@/lib/domain/permissions";
import { buildHotelTimesheet } from "@/lib/domain/vms";
import {
  extractUpdXmlsFromUpload,
  parseUpdXml,
  reconcileUpdWithTimesheet,
} from "@/lib/domain/diadoc-upd";
import { safeParseFormData } from "@/lib/validation/primitives";
import { checkRateLimit } from "@/lib/rate-limit";
import { mskMonthBounds, parseMskDateEnd, parseMskDateStart } from "@/lib/datetime";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 МБ (ZIP-архив из Диадока с PDF и XML)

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
    return NextResponse.json(
      { error: "Приложите ZIP-архив или XML-файл УПД из Диадока (ON_NSCHFDOPPR_*.xml)" },
      { status: 400 },
    );
  }
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "Файл или ZIP-архив УПД не должен превышать 25 МБ" },
      { status: 400 },
    );
  }

  const buf = Buffer.from(await file.arrayBuffer());
  let extracted: { isArchive: boolean; files: Array<{ fileName: string; xml: string }> };
  try {
    extracted = extractUpdXmlsFromUpload(buf, file.name);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Не удалось прочитать файл или ZIP-архив";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const parsedUpds = extracted.files
    .map((f) => ({ fileName: f.fileName, upd: parseUpdXml(f.xml) }))
    .filter((item) => item.upd.lines.length > 0);

  if (parsedUpds.length === 0) {
    return NextResponse.json(
      {
        error: extracted.isArchive
          ? "Внутри ZIP-архива не найден XML-файл УПД со строками услуг (<СведТов>). Проверьте, что архив содержит основной файл ON_NSCHFDOPPR_*.xml."
          : "Не удалось найти строки <СведТов> в XML. Загрузите основной файл УПД ON_NSCHFDOPPR_*.xml или весь ZIP-архив из Диадока.",
      },
      { status: 400 },
    );
  }

  const now = new Date();
  const mskNow = new Date(now.getTime() + 3 * 3_600_000);
  const monthBounds = mskMonthBounds(mskNow.getUTCFullYear(), mskNow.getUTCMonth());
  const from = parseMskDateStart(fromStr) ?? monthBounds.start;
  const to = parseMskDateEnd(toStr) ?? monthBounds.end;

  const ts = await buildHotelTimesheet({ orgId: ctx.org.id, from, to });
  // Сверяемся строго по сменам HR-агентств (самостоятельные самозанятые идут по чекам НПД, а не по УПД)
  const reconciled = parsedUpds.map((item) => ({
    ...reconcileUpdWithTimesheet(item.upd, ts.agencySummaries, ctx.org.inn),
    sourceFile: item.fileName,
  }));

  return NextResponse.json({
    ...reconciled[0],
    isArchive: extracted.isArchive,
    results: reconciled,
  });
}
