import { NextRequest } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { getCurrentUser } from "@/lib/auth";
import { canViewDocumentUrl } from "@/lib/domain/documents";

const INLINE_IMAGE_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export async function GET(_req: NextRequest, { params }: { params: { file: string } }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const filename = path.basename(params.file);
  if (!filename || filename.startsWith(".")) {
    return new Response("Not found", { status: 404 });
  }

  const allowed = await canViewDocumentUrl(user.id, `/uploads/${filename}`);
  if (!allowed) return new Response("Forbidden", { status: 403 });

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
        "Cache-Control": "private, max-age=300",
        ...(inlineMime ? {} : { "Content-Disposition": `attachment; filename="${filename}"` }),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
