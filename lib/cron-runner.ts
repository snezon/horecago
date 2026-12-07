import { NextResponse } from "next/server";

const runningTasks = new Set<string>();

export function isCronTaskRunning(name: string): boolean {
  return runningTasks.has(name);
}

/**
 * Обёртка для cron-роутов:
 * - Защищает от наложения (overlap) одной и той же задачи внутри процесса
 * - Логирует длительность и ошибки в структурированном JSON
 * - Гарантирует освобождение лока в finally и предсказуемый JSON-ответ 500 при сбое
 */
export async function runCronTask<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<NextResponse> {
  if (runningTasks.has(name)) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "cron_skipped_overlap",
        task: name,
        ts: new Date().toISOString(),
      }),
    );
    return NextResponse.json(
      { skipped: true, reason: "already_running", task: name },
      { status: 409 },
    );
  }

  runningTasks.add(name);
  const startedAt = Date.now();
  try {
    const result = await fn();
    const durationMs = Date.now() - startedAt;
    if (process.env.NODE_ENV !== "test") {
      console.info(
        JSON.stringify({
          level: "info",
          event: "cron_completed",
          task: name,
          durationMs,
          ts: new Date().toISOString(),
        }),
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    console.error(
      JSON.stringify({
        level: "error",
        event: "cron_failed",
        task: name,
        durationMs,
        error: err instanceof Error ? err.message : String(err),
        ts: new Date().toISOString(),
      }),
    );
    return NextResponse.json(
      { error: "cron_failed", task: name },
      { status: 500 },
    );
  } finally {
    runningTasks.delete(name);
  }
}
