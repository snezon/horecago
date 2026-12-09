import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasConsent } from "@/lib/domain/consent";
import { canUploadFor } from "@/lib/domain/documents";
import { agencyIdsOf } from "@/lib/domain/access";
import { resubmitRevisionClearances } from "@/lib/domain/clearances";
import { parseLocalDateInput } from "@/lib/datetime";
import { appUrl } from "@/lib/app-url";
import { verifySameOriginRequest } from "@/lib/csrf";
import { matchesFileMagic } from "@/lib/file-magic";
import { checkRateLimit } from "@/lib/rate-limit";
import { safeParseFormData } from "@/lib/validation/primitives";
import { getUploadsDir } from "@/lib/uploads";

const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_DOCS_PER_WORKER = 25;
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
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user || (user.role !== "WORKER" && user.role !== "AGENCY")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const basePath = user.role === "AGENCY" ? "/agency/workers" : "/profile";

  const rl = checkRateLimit({
    key: `doc-upload:${user.id}`,
    windowMs: 10 * 60_000,
    max: 25,
  });
  if (!rl.allowed) {
    return failDoc(req, basePath, "Слишком много загрузок подряд. Подождите пару минут.", 429);
  }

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

  // Для самозарегистрированного работника требуем его согласие ПДн в ЛК.
  // Для активного сотрудника HR-агентства согласие уже получено агентством по договору с работником,
  // и агентство передаёт сканы в платформу для проверки СБ (canUploadFor гарантирует ACTIVE-связь).
  if (user.role === "WORKER" && !(await hasConsent(workerId))) {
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

  const file = form.get("file");
  if (!(file instanceof File)) return failDoc(req, basePath, "Выберите файл документа", 400);
  if (file.size === 0 || file.size > MAX_DOC_BYTES) {
    return failDoc(req, basePath, "Размер файла не должен превышать 10 МБ", 400);
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_DOC_EXTS.has(ext)) {
    return failDoc(req, basePath, "Допустимы только PDF, JPG, PNG, WEBP или HEIC", 400);
  }

  const existingCount = await prisma.document.count({ where: { workerId } });
  if (existingCount >= MAX_DOCS_PER_WORKER) {
    return failDoc(req, basePath, `Максимум ${MAX_DOCS_PER_WORKER} документов на сотрудника`, 400);
  }

  const buf = Buffer.from(await file.arrayBuffer());
  if (!matchesFileMagic(buf, ext)) {
    return failDoc(req, basePath, "Содержимое файла не соответствует заявленному формату", 400);
  }

  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = getUploadsDir();
  await mkdir(uploadDir, { recursive: true });
  const diskPath = path.join(uploadDir, safeName);
  await writeFile(diskPath, buf);

  const cleanFilename = path.basename(file.name).slice(0, 180) || `document${ext}`;
  try {
    // Гарантируем наличие WorkerProfile (FK Document.workerId -> WorkerProfile.userId, защита от P2003)
    await prisma.workerProfile.upsert({
      where: { userId: workerId },
      update: {},
      create: { userId: workerId },
    });
    await prisma.document.create({
      data: {
        workerId,
        kind,
        filename: cleanFilename,
        url: `/uploads/${safeName}`,
        expiresAt,
        uploadedById: user.id,
      },
    });
  } catch (err) {
    await unlink(diskPath).catch(() => {});
    throw err;
  }

  // UX-1: после загрузки сканов автоматически возвращаем допуск СБ из REVISION обратно в PENDING
  const uploaderAgencyId =
    user.role === "AGENCY" ? (await agencyIdsOf(user.id))[0] ?? null : null;
  await resubmitRevisionClearances(workerId, uploaderAgencyId).catch(() => {});

  const redirectTo = user.role === "AGENCY" ? "/agency/workers?ok=updated" : "/profile?doc=ok";
  return NextResponse.redirect(appUrl(redirectTo), 303);
}
