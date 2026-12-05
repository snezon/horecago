import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedShiftFile } from "@/lib/domain/shift-files";
import { getHotelContext } from "@/lib/domain/permissions";
import { appUrl } from "@/lib/app-url";

const MAX_SHIFT_FILE_BYTES = 10 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "HR") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ctx = await getHotelContext(user.id);

  const form = await req.formData();
  const shiftId = String(form.get("shiftId") ?? "").trim();

  // Владение проверяем запросом, а не доверием к форме: обработчик вызывается
  // напрямую, разметка его не защищает.
  const shift = await prisma.shift.findFirst({
    where: {
      id: shiftId,
      OR: [
        { hrId: user.id },
        ...(ctx && ctx.can("SHIFTS") ? [{ orgId: ctx.org.id }] : []),
      ],
    },
  });
  if (!shift) {
    return NextResponse.json({ error: "Смена не найдена" }, { status: 404 });
  }

  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });
  if (file.size === 0 || file.size > MAX_SHIFT_FILE_BYTES) {
    return NextResponse.json({ error: "Размер файла не должен превышать 10 МБ" }, { status: 400 });
  }

  if (!isAllowedShiftFile(file.name)) {
    return NextResponse.json(
      { error: "Такой тип файла загрузить нельзя" },
      { status: 400 },
    );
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

  return NextResponse.redirect(appUrl(`/hr/shifts/${shift.id}`), 303);
}
