import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";
import { canAccessDepartment, getHotelContext } from "@/lib/domain/permissions";
import { appUrl } from "@/lib/app-url";
import { verifySameOriginRequest } from "@/lib/csrf";
import { matchesFileMagic } from "@/lib/file-magic";
import { checkRateLimit } from "@/lib/rate-limit";
import { safeParseFormData } from "@/lib/validation/primitives";

const MAX_SHIFT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_SHIFT = 10;

function failShiftFile(req: NextRequest, shiftId: string, error: string, status: number) {
  if (req.headers.get("accept")?.includes("text/html")) {
    return NextResponse.redirect(
      appUrl(`/hr/shifts/${shiftId}?fileError=${encodeURIComponent(error)}`),
      303,
    );
  }
  return NextResponse.json({ error }, { status });
}

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user || user.role !== "HR") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ctx = await getHotelContext(user.id);

  if (!ctx || !ctx.can("SHIFTS")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const rl = checkRateLimit({
    key: `shift-file:${user.id}`,
    windowMs: 10 * 60_000,
    max: 25,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Слишком много загрузок подряд" }, { status: 429 });
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const form = parsedForm.formData;
  const shiftId = String(form.get("shiftId") ?? "").trim();

  // Владение проверяем запросом по активному отелю, а не доверием к форме.
  const shift = await prisma.shift.findFirst({
    where: {
      id: shiftId,
      orgId: ctx.org.id,
    },
    include: { department: { select: { name: true } } },
  });
  if (!shift) {
    return NextResponse.json({ error: "Смена не найдена" }, { status: 404 });
  }
  if (!canAccessDepartment(ctx, shift.department?.name ?? null)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) return failShiftFile(req, shift.id, "Выберите файл для загрузки", 400);
  if (file.size === 0 || file.size > MAX_SHIFT_FILE_BYTES) {
    return failShiftFile(req, shift.id, "Размер файла не должен превышать 10 МБ", 400);
  }

  if (!isAllowedShiftFile(file.name)) {
    return failShiftFile(req, shift.id, "Такой тип файла загрузить нельзя", 400);
  }

  const existingFiles = await prisma.shiftFile.count({ where: { shiftId: shift.id } });
  if (existingFiles >= MAX_FILES_PER_SHIFT) {
    return failShiftFile(req, shift.id, `Максимум ${MAX_FILES_PER_SHIFT} файлов на смену`, 400);
  }

  // Имя на диске случайное: исходное имя пользователя в путь не пускаем.
  const ext = (path.extname(file.name) || "").toLowerCase();
  const buf = Buffer.from(await file.arrayBuffer());
  if (!matchesFileMagic(buf, ext)) {
    return failShiftFile(req, shift.id, "Содержимое файла не соответствует формату", 400);
  }

  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  const diskPath = path.join(uploadDir, safeName);
  await writeFile(diskPath, buf);

  const cleanFilename = path.basename(file.name).slice(0, 180) || `file${ext}`;
  try {
    await prisma.shiftFile.create({
      data: {
        shiftId: shift.id,
        filename: cleanFilename,
        url: `/uploads/${safeName}`,
        uploadedById: user.id,
      },
    });
  } catch (err) {
    await unlink(diskPath).catch(() => {});
    throw err;
  }

  return NextResponse.redirect(appUrl(`/hr/shifts/${shift.id}?file=ok`), 303);
}
