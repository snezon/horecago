import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import type { ScannedDocumentFields, ScanDocKind } from "@/lib/domain/document-ocr";

const MAX_SCAN_BYTES = 10 * 1024 * 1024;

/**
 * POST /api/integrations/scan-document
 * Если на сервере задан `GEMINI_API_KEY`, распознаёт фото паспорта РФ или
 * медкнижки через Gemini Vision за ~2 секунды.
 * Если ключ не задан — возвращает `{ mode: "client_ocr" }`, и телефон
 * мгновенно распознаёт документ локально через Tesseract.js (152-ФЗ friendly).
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = checkRateLimit({
    key: `doc-scan:${user.id}`,
    windowMs: 10 * 60_000,
    max: 20,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Слишком много сканов подряд, подождите минуту" }, { status: 429 });
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    return NextResponse.json({ mode: "client_ocr" });
  }

  const form = await req.formData();
  const file = form.get("file");
  const kind = String(form.get("kind") ?? "AUTO") as ScanDocKind;
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_SCAN_BYTES) {
    return NextResponse.json({ error: "Приложите фото документа до 10 МБ" }, { status: 400 });
  }

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    const base64 = buf.toString("base64");
    const mimeType = file.type || "image/jpeg";

    const prompt =
      kind === "MED_BOOK"
        ? "Извлеки данные из фото российской личной медицинской книжки (ЛМК). Верни СТРОГО JSON без markdown: {\"fullName\": string|null, \"medBookNumber\": string|null, \"medBookExpiresAt\": \"YYYY-MM-DD\"|null, \"birthDate\": \"YYYY-MM-DD\"|null}."
        : "Извлеки данные из фото российского паспорта (разворот или прописка). Верни СТРОГО JSON без markdown: {\"fullName\": string|null, \"birthDate\": \"YYYY-MM-DD\"|null, \"passportSeries\": \"4 digits\"|null, \"passportNumber\": \"6 digits\"|null, \"homeAddress\": string|null}.";

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: base64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(12_000),
      },
    );

    if (!res.ok) {
      return NextResponse.json({ mode: "client_ocr" });
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(rawJson) as Partial<ScannedDocumentFields>;

    const labels: string[] = [];
    if (parsed.fullName) labels.push(`ФИО: ${parsed.fullName}`);
    if (parsed.passportSeries && parsed.passportNumber) {
      labels.push(`Паспорт: ${parsed.passportSeries} ${parsed.passportNumber}`);
    }
    if (parsed.medBookNumber) labels.push(`ЛМК № ${parsed.medBookNumber}`);
    if (parsed.birthDate) labels.push(`Дата рожд.: ${parsed.birthDate}`);

    const fields: ScannedDocumentFields = {
      docType: kind === "MED_BOOK" ? "MED_BOOK" : "PASSPORT",
      fullName: parsed.fullName ?? null,
      birthDate: parsed.birthDate ?? null,
      passportSeries: parsed.passportSeries?.replace(/\D/g, "").slice(0, 4) || null,
      passportNumber: parsed.passportNumber?.replace(/\D/g, "").slice(0, 6) || null,
      medBookNumber: parsed.medBookNumber ?? null,
      medBookExpiresAt: parsed.medBookExpiresAt ?? null,
      inn: parsed.inn ?? null,
      homeAddress: parsed.homeAddress ?? null,
      detectedLabels: labels,
    };

    return NextResponse.json({ mode: "cloud_vision", fields });
  } catch {
    return NextResponse.json({ mode: "client_ocr" });
  }
}
