import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { checkRateLimit } from "@/lib/rate-limit";
import type { ScanDocKind } from "@/lib/domain/document-ocr";
import {
  detectYandexMimeFromBuffer,
  scanRussianDocumentWithYandex,
} from "@/lib/domain/yandex-ocr";
import { isValidScanBuffer } from "@/lib/file-magic";
import { safeParseFormData } from "@/lib/validation/primitives";

const MAX_SCAN_BYTES = 10 * 1024 * 1024;

/**
 * POST /api/integrations/scan-document
 * Распознавание паспорта РФ и медкнижки (ЛМК) через Yandex Cloud Vision OCR + YandexGPT
 * (российский контур, 152-ФЗ). Если ключи не заданы — отдаёт `{ mode: "client_ocr" }`.
 */
export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const isUnverifiedReal =
    !user.emailVerifiedAt && !user.email.toLowerCase().endsWith("@miniapp.horecago.local");
  const maxPer10Min = isUnverifiedReal ? 2 : user.role === "WORKER" ? 8 : 20;
  const maxPerDay = isUnverifiedReal ? 3 : user.role === "WORKER" ? 20 : 120;
  const rl = checkRateLimit({
    key: `doc-scan:${user.id}`,
    windowMs: 10 * 60_000,
    max: maxPer10Min,
  });
  const rlDaily = checkRateLimit({
    key: `doc-scan-day:${user.id}`,
    windowMs: 24 * 60 * 60_000,
    max: maxPerDay,
  });
  if (!rl.allowed || !rlDaily.allowed) {
    return NextResponse.json(
      { error: "Слишком много сканов подряд, подождите немного" },
      { status: 429 },
    );
  }

  const yandexKey = process.env.YANDEX_API_KEY?.trim();
  const yandexFolder = process.env.YANDEX_FOLDER_ID?.trim();
  if (!yandexKey || !yandexFolder) {
    return NextResponse.json(
      { error: "Автораспознавание документов временно не настроено — введите данные вручную" },
      { status: 503 },
    );
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const form = parsedForm.formData;
  const file = form.get("file");
  const kindRaw = String(form.get("kind") ?? "AUTO");
  const kind: ScanDocKind =
    kindRaw === "PASSPORT" || kindRaw === "MED_BOOK" ? kindRaw : "AUTO";

  if (!(file instanceof File) || file.size === 0 || file.size > MAX_SCAN_BYTES) {
    return NextResponse.json(
      { error: "Приложите фото или PDF документа до 10 МБ" },
      { status: 400 },
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isValidScanBuffer(buffer) || !detectYandexMimeFromBuffer(buffer)) {
      return NextResponse.json(
        { error: "Поддерживаются только JPG, PNG или PDF (файлы HEIC/WEBP предварительно сохраните как JPG)" },
        { status: 400 },
      );
    }
    const fields = await scanRussianDocumentWithYandex({
      buffer,
      fileType: file.type || "image/jpeg",
      fileName: file.name || "doc.jpg",
      kind,
      apiKey: yandexKey,
      folderId: yandexFolder,
    });

    return NextResponse.json({ mode: "yandex_ocr", fields });
  } catch (err) {
    console.error("[scan-document] Yandex OCR error:", err);
    return NextResponse.json(
      { error: "Не удалось распознать документ через OCR — попробуйте более чёткий снимок или заполните поля вручную" },
      { status: 502 },
    );
  }
}
