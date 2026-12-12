import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedPhoto } from "@/lib/domain/worker-photo";
import { appUrl } from "@/lib/app-url";
import { verifySameOriginRequest } from "@/lib/csrf";
import { matchesFileMagic } from "@/lib/file-magic";
import { checkRateLimit } from "@/lib/rate-limit";
import { safeParseFormData } from "@/lib/validation/primitives";
import { getUploadsDir } from "@/lib/uploads";

const MAX_BYTES = 8 * 1024 * 1024;

function failUpload(req: NextRequest, error: string, status: number) {
  if (req.headers.get("accept")?.includes("text/html")) {
    return NextResponse.redirect(
      appUrl(`/profile?photoError=${encodeURIComponent(error)}`),
      303,
    );
  }
  return NextResponse.json({ error }, { status });
}

export async function POST(req: NextRequest) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user || user.role !== "WORKER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = checkRateLimit({
    key: `photo-upload:${user.id}`,
    windowMs: 10 * 60_000,
    max: 15,
  });
  if (!rl.allowed) {
    return failUpload(req, "Слишком много загрузок фото подряд. Подождите пару минут.", 429);
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const form = parsedForm.formData;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return failUpload(req, "Выберите файл фотографии", 400);
  }

  if (!isAllowedPhoto(file.name)) {
    return failUpload(req, "Нужна фотография (JPG, PNG, WEBP или HEIC)", 400);
  }
  if (file.size > MAX_BYTES) {
    return failUpload(req, "Файл больше 8 МБ — выберите фото меньшего размера", 400);
  }

  const ext = (path.extname(file.name) || "").toLowerCase();
  if (ext === ".heic" || ext === ".heif") {
    return failUpload(
      req,
      "Формат HEIC не отображается в большинстве браузеров — загрузите фото в JPG, PNG или WEBP",
      400,
    );
  }
  const buf = Buffer.from(await file.arrayBuffer());
  if (!matchesFileMagic(buf, ext)) {
    return failUpload(req, "Файл не является корректным изображением", 400);
  }

  const prevProfile = await prisma.workerProfile.findUnique({
    where: { userId: user.id },
    select: { photoUrl: true },
  });

  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = getUploadsDir();
  await mkdir(uploadDir, { recursive: true });
  const diskPath = path.join(uploadDir, safeName);
  await writeFile(diskPath, buf);

  try {
    await prisma.workerProfile.upsert({
      where: { userId: user.id },
      update: { photoUrl: `/uploads/${safeName}` },
      create: { userId: user.id, photoUrl: `/uploads/${safeName}` },
    });
  } catch (err) {
    await unlink(diskPath).catch(() => {});
    throw err;
  }

  if (prevProfile?.photoUrl) {
    await unlink(path.join(uploadDir, path.basename(prevProfile.photoUrl))).catch(() => {});
  }

  return NextResponse.redirect(appUrl("/profile?photo=ok"), 303);
}
