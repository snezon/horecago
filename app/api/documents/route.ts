import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasConsent } from "@/lib/domain/consent";
import { canUploadFor } from "@/lib/domain/documents";
import { parseLocalDateInput } from "@/lib/datetime";
import { appUrl } from "@/lib/app-url";
import { safeParseFormData } from "@/lib/validation/primitives";

const MAX_DOC_BYTES = 10 * 1024 * 1024;
const ALLOWED_DOC_EXTS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);
const ALLOWED_DOC_KINDS = new Set(["PASSPORT", "MED_BOOK", "OTHER"]);

function failDoc(req: NextRequest, basePath: string, error: string, status: number) {
  if (req.headers.get("accept")?.includes("text/html")) {
    return NextResponse.redirect(
      appUrl(`${basePath}?docError=${encodeURIComponent(error)}`),
      303,
    );
  }
  return NextResponse.json({ error }, { status });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "WORKER" && user.role !== "AGENCY")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const basePath = user.role === "AGENCY" ? "/agency/workers" : "/profile";

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const form = parsedForm.formData;
  const workerIdRaw = form.get("workerId");
  const workerId =
    workerIdRaw && String(workerIdRaw).trim() ? String(workerIdRaw).trim() : user.id;

  // Загрузка "за себя" доступна только самому работнику — у агентства нет
  // WorkerProfile, оно всегда указывает workerId явно.
  if (workerId === user.id) {
    if (user.role !== "WORKER") {
      return failDoc(req, basePath, "Недостаточно прав для загрузки документа", 401);
    }
  } else if (!(await canUploadFor(user.id, workerId))) {
    return failDoc(req, basePath, "Вы не можете загружать документы за этого работника", 403);
  }

  if (!(await hasConsent(workerId))) {
    return failDoc(
      req,
      basePath,
      "Загрузка документов доступна только после согласия работника на обработку персональных данных",
      403,
    );
  }

  const rawKind = String(form.get("kind") ?? "OTHER");
  const kind = ALLOWED_DOC_KINDS.has(rawKind) ? rawKind : "OTHER";
  const expiresAtRaw = form.get("expiresAt");
  const expiresAtStr = expiresAtRaw ? String(expiresAtRaw).trim() : "";

  // Проверка обязательности — не только атрибут в разметке: обработчик
  // вызывается напрямую, разметка его не защищает.
  if (kind === "MED_BOOK" && !expiresAtStr) {
    return failDoc(req, basePath, "Укажите срок действия медкнижки", 400);
  }

  let expiresAt: Date | null = null;
  if (expiresAtStr) {
    // Разбираем вручную как локальную полночь, а не через new Date(str) —
    // иначе "ГГГГ-ММ-ДД" уйдёт в UTC-полночь, а shiftStart сравнивается в
    // локальном времени процесса, и сравнение по дню поплывёт при смене
    // часового пояса сервера. См. lib/datetime.ts.
    expiresAt = parseLocalDateInput(expiresAtStr);
    if (!expiresAt) {
      return failDoc(req, basePath, "Некорректная дата окончания срока", 400);
    }
  }

  const file = form.get("file") as File | null;
  if (!file) return failDoc(req, basePath, "Выберите файл документа", 400);
  if (file.size === 0 || file.size > MAX_DOC_BYTES) {
    return failDoc(req, basePath, "Размер файла не должен превышать 10 МБ", 400);
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_DOC_EXTS.has(ext)) {
    return failDoc(req, basePath, "Допустимы только PDF, JPG, PNG, WEBP или HEIC", 400);
  }
  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  const buf = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(uploadDir, safeName), buf);

  await prisma.document.create({
    data: {
      workerId,
      kind,
      filename: file.name,
      url: `/uploads/${safeName}`,
      expiresAt,
      uploadedById: user.id,
    },
  });

  const redirectTo = user.role === "AGENCY" ? "/agency/workers?ok=updated" : "/profile?doc=ok";
  return NextResponse.redirect(appUrl(redirectTo), 303);
}
