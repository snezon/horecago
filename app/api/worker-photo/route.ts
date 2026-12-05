import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { randomBytes } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAllowedPhoto } from "@/lib/domain/worker-photo";
import { appUrl } from "@/lib/app-url";

const MAX_BYTES = 8 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "WORKER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const file = form.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });

  if (!isAllowedPhoto(file.name)) {
    return NextResponse.json({ error: "Нужна фотография" }, { status: 400 });
  }
  // Снимок с телефона легко весит десятки мегабайт — принимать их незачем.
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Файл больше 8 МБ" }, { status: 400 });
  }

  const ext = path.extname(file.name) || "";
  const safeName = `${randomBytes(12).toString("hex")}${ext}`;
  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });
  await writeFile(path.join(uploadDir, safeName), Buffer.from(await file.arrayBuffer()));

  await prisma.workerProfile.upsert({
    where: { userId: user.id },
    update: { photoUrl: `/uploads/${safeName}` },
    create: { userId: user.id, photoUrl: `/uploads/${safeName}` },
  });

  return NextResponse.redirect(appUrl("/profile?photo=ok"), 303);
}
