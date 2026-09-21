import { prisma } from "@/lib/db";
import { sanitizeMetroInput, stationKey } from "@/lib/domain/metro-input";

/**
 * Поисковый слой профиля: город и станции в нормализованном виде.
 *
 * Ключ города считает общий модуль — формула на весь продукт должна быть
 * одна, иначе соискатель из Клина перестаёт видеть смену в Клину.
 */
export { cityKeyOf } from "@/lib/domain/city";

import { cityKeyOf } from "@/lib/domain/city";

export function metroKeysOf(metro: string | null | undefined): {
  stationKey: string;
  name: string;
}[] {
  return sanitizeMetroInput(metro ?? "").map((name) => ({
    stationKey: stationKey(name),
    name,
  }));
}

/** Приводит поисковый слой профиля к тому, что сейчас в его полях. */
export async function reindexWorker(
  userId: string,
  city: string | null,
  metro: string | null,
): Promise<void> {
  const stations = metroKeysOf(metro);

  await prisma.workerProfile.update({
    where: { userId },
    data: { cityKey: cityKeyOf(city) },
  });
  await prisma.workerMetro.deleteMany({ where: { workerId: userId } });
  if (stations.length > 0) {
    await prisma.workerMetro.createMany({
      data: stations.map((s) => ({ workerId: userId, ...s })),
    });
  }
}
