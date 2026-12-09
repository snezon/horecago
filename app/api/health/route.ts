import { NextResponse } from "next/server";
import { access } from "fs/promises";
import { prisma } from "@/lib/db";
import { getUploadsDir } from "@/lib/uploads";

export const dynamic = "force-dynamic";

/**
 * GET /api/health
 * Проверка живости приложения и БД для внешнего мониторинга / systemd / балансировщика.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    await prisma.$queryRawUnsafe("SELECT 1;");
    const uploadDir = getUploadsDir();
    let uploadsOk = true;
    try {
      await access(uploadDir);
    } catch {
      uploadsOk = false;
    }

    return NextResponse.json(
      {
        status: "ok",
        db: "ok",
        uploadsDir: uploadsOk ? "ok" : "missing",
        latencyMs: Date.now() - startedAt,
        uptimeSec: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[health] DB check failed:", err);
    return NextResponse.json(
      {
        status: "error",
        db: "unreachable",
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
