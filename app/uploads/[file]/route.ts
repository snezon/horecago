import { NextRequest } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canViewDocumentUrl } from "@/lib/domain/documents";
import { recordPiiAccess } from "@/lib/audit";
import { clientIpOf } from "@/lib/rate-limit";

const INLINE_IMAGE_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export async function GET(req: NextRequest, { params }: { params: { file: string } }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const filename = path.basename(params.file);
  if (!filename || filename.startsWith(".")) {
    return new Response("Not found", { status: 404 });
  }

  const url = `/uploads/${filename}`;
  const allowed = await canViewDocumentUrl(user.id, url);
  if (!allowed) return new Response("Forbidden", { status: 403 });

  // 152-ФЗ: логируем каждое открытие паспорта/медкнижки (Document) другим пользователем
  const doc = await prisma.document.findFirst({
    where: { url },
    select: { workerId: true, kind: true },
  });
  if (doc && doc.workerId !== user.id) {
    await recordPiiAccess({
      actorUserId: user.id,
      targetWorkerId: doc.workerId,
      action: "VIEW_DOCUMENT",
      resource: `${doc.kind}:${filename}`,
      ip: clientIpOf(req),
    });
  }

  const uploadDir = process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads");
  const filePath = path.join(uploadDir, filename);
  const ext = path.extname(filename).toLowerCase();
  const inlineMime = INLINE_IMAGE_MIME[ext];

  try {
    const data = await readFile(filePath);
    return new Response(data, {
      headers: {
        "Content-Type": inlineMime ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "private, no-store",
        ...(inlineMime ? {} : { "Content-Disposition": `attachment; filename="${filename}"` }),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
