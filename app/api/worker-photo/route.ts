import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir, unlink } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedPhoto } from "@/lib/domain/worker-photo";
import { appUrl } from "@/lib/app-url";
import { safeParseFormData } from "@/lib/validation/primitives";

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
  const user = await getCurrentUser();
  if (!user || user.role !== "WORKER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const form = parsedForm.formData;
  const file = form.get("file") as File | null;
  if (!file || file.size === 0) {
    return failUpload(req, "Выберите файл фотографии", 400);
  }

  if (!isAllowedPhoto(file.name)) {
    return failUpload(req, "Нужна фотография (JPG, PNG, WEBP или HEIC)", 400);
  }
  // Снимок с телефона легко весит десятки мегабайт — принимать их незачем.
  if (file.size > MAX_BYTES) {
    return failUpload(req, "Файл больше 8 МБ — выберите фото меньшего размера", 400);
  }

  const prevProfile = await prisma.workerProfile.findUnique({
    where: { userId: user.id },
    select: { photoUrl: true },
  });

  const ext = (path.extname(file.name) || "").toLowerCase();
  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  await writeFile(path.join(uploadDir, safeName), Buffer.from(await file.arrayBuffer()));

  await prisma.workerProfile.upsert({
    where: { userId: user.id },
    update: { photoUrl: `/uploads/${safeName}` },
    create: { userId: user.id, photoUrl: `/uploads/${safeName}` },
  });

  if (prevProfile?.photoUrl) {
    await unlink(path.join(uploadDir, path.basename(prevProfile.photoUrl))).catch(() => {});
  }

  return NextResponse.redirect(appUrl("/profile?photo=ok"), 303);
}
