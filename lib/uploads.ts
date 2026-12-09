import path from "path";

/**
 * Единый резолвер директории загрузок (AI-1):
 * пустая строка `UPLOADS_DIR=""` из `.env.example` откатывается к `./uploads`,
 * а не к `""` (которое даёт `mkdir("") -> ENOENT`).
 */
export function getUploadsDir(): string {
  return process.env.UPLOADS_DIR?.trim() || path.join(process.cwd(), "uploads");
}
