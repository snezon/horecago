import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  pragmasApplied?: boolean;
};

export const prisma = globalForPrisma.prisma ?? new PrismaClient();
// Кэшируем единый PrismaClient и в dev, и в production (чтобы все чанки Next.js делили один пул и PRAGMA)
globalForPrisma.prisma = prisma;

/**
 * Обе директивы возвращают значение, поэтому применяются через $queryRawUnsafe:
 * $executeRawUnsafe отказывается выполнять запросы с результатом
 * («Execute returned results, which is not allowed in SQLite»).
 *
 * journal_mode пишется в сам файл базы и переживает перезапуск,
 * а busy_timeout — настройка соединения и задаётся заново каждый раз.
 */
if (!globalForPrisma.pragmasApplied) {
  globalForPrisma.pragmasApplied = true;
  // SQLite по умолчанию блокирует базу целиком на запись.
  // WAL позволяет читать во время записи — при нескольких агентствах это обязательно.
  prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL;").catch((e) => {
    console.error("Не удалось включить WAL:", e);
  });
  prisma.$queryRawUnsafe("PRAGMA synchronous=NORMAL;").catch((e) => {
    console.error("Не удалось задать synchronous=NORMAL:", e);
  });
  prisma.$queryRawUnsafe("PRAGMA foreign_keys=ON;").catch((e) => {
    console.error("Не удалось включить foreign_keys:", e);
  });
  // При конкурентной записи (условные updateMany в найме) база может быть занята
  // долю секунды — ждём вместо мгновенной ошибки SQLITE_BUSY.
  prisma.$queryRawUnsafe("PRAGMA busy_timeout=5000;").catch((e) => {
    console.error("Не удалось задать busy_timeout:", e);
  });
}
