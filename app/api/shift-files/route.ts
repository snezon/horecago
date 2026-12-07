import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";
import { getHotelContext } from "@/lib/domain/permissions";
import { appUrl } from "@/lib/app-url";
import { safeParseFormData } from "@/lib/validation/primitives";

const MAX_SHIFT_FILE_BYTES = 10 * 1024 * 1024;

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
  const user = await getCurrentUser();
  if (!user || user.role !== "HR") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ctx = await getHotelContext(user.id);

  if (!ctx || !ctx.can("SHIFTS")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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
  });
  if (!shift) {
    return NextResponse.json({ error: "Смена не найдена" }, { status: 404 });
  }

  const file = form.get("file") as File | null;
  if (!file) return failShiftFile(req, shift.id, "Выберите файл для загрузки", 400);
  if (file.size === 0 || file.size > MAX_SHIFT_FILE_BYTES) {
    return failShiftFile(req, shift.id, "Размер файла не должен превышать 10 МБ", 400);
  }

  if (!isAllowedShiftFile(file.name)) {
    return failShiftFile(req, shift.id, "Такой тип файла загрузить нельзя", 400);
  }

  // Имя на диске случайное: исходное имя пользователя в путь не пускаем.
  const ext = path.extname(file.name) || "";
  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  const buf = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(uploadDir, safeName), buf);

  await prisma.shiftFile.create({
    data: {
      shiftId: shift.id,
      filename: file.name,
      url: `/uploads/${safeName}`,
      uploadedById: user.id,
    },
  });

  return NextResponse.redirect(appUrl(`/hr/shifts/${shift.id}?file=ok`), 303);
}
