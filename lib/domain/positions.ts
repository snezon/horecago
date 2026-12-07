import { prisma } from "@/lib/db";

export type MergeResult = {
  shifts: number;
  skills: number;
  duplicates: number;
};

/**
 * Убирает позицию из справочника, перенося всё, что на неё ссылается, на
 * другую. Просто удалить нельзя: на позиции висят смены и навыки работников,
 * и потерять их значило бы стереть историю и умения людей.
 *
 * Навык, который у работника уже есть, не дублируется — пара
 * (работник, позиция) уникальна.
 */
export async function mergePosition(
  fromId: number,
  intoId: number,
): Promise<MergeResult> {
  if (fromId === intoId) throw new Error("Позиция не может заменять саму себя");

  return prisma.$transaction(async (tx) => {
    const shifts = await tx.shift.updateMany({
      where: { positionId: fromId },
      data: { positionId: intoId },
    });

    // Переносим тарифные сетки (PositionGrade) отелей, чтобы каскадное удаление Position их не стёрло
    const fromGrades = await tx.positionGrade.findMany({ where: { positionId: fromId } });
    for (const g of fromGrades) {
      const targetGrade = await tx.positionGrade.findUnique({
        where: { orgId_positionId_name: { orgId: g.orgId, positionId: intoId, name: g.name } },
        select: { id: true },
      });
      if (targetGrade) {
        await tx.shift.updateMany({
          where: { gradeId: g.id },
          data: { gradeId: targetGrade.id },
        });
        await tx.positionGrade.delete({ where: { id: g.id } });
      } else {
        await tx.positionGrade.update({
          where: { id: g.id },
          data: { positionId: intoId },
        });
      }
    }

    const skills = await tx.workerSkill.findMany({ where: { positionId: fromId } });
    const already = await tx.workerSkill.findMany({
      where: { positionId: intoId, workerId: { in: skills.map((s) => s.workerId) } },
    });
    const alreadyIds = new Set(already.map((s) => s.workerId));

    const moved = skills.filter((s) => !alreadyIds.has(s.workerId));
    for (const skill of moved) {
      await tx.workerSkill.update({
        where: { workerId_positionId: { workerId: skill.workerId, positionId: fromId } },
        data: { positionId: intoId },
      });
    }
    await tx.workerSkill.deleteMany({ where: { positionId: fromId } });
    await tx.position.delete({ where: { id: fromId } });

    return {
      shifts: shifts.count,
      skills: moved.length,
      duplicates: skills.length - moved.length,
    };
  });
}

/**
 * Разводит склейку «Ресепшн/Администратор» на две позиции: это разные работы,
 * и соискатель на ресепшн не тот же человек, что администратор зала.
 *
 * Старая запись переименовывается, а не удаляется: на ней висят смены и
 * навыки работников, и удаление стёрло бы их историю. Если «Администратор»
 * уже заведён, переименование упёрлось бы в уникальность имени — в этом
 * случае переносим всё на существующую позицию через mergePosition.
 */
export async function splitReceptionAdmin(): Promise<{
  renamed: string;
  created: string;
}> {
  const merged = await prisma.position.findUnique({
    where: { name: "Ресепшн/Администратор" },
  });

  if (merged) {
    const existingAdmin = await prisma.position.findUnique({
      where: { name: "Администратор" },
    });
    if (existingAdmin) {
      await mergePosition(merged.id, existingAdmin.id);
    } else {
      await prisma.position.update({
        where: { id: merged.id },
        data: { name: "Администратор" },
      });
    }
  }

  await prisma.position.upsert({
    where: { name: "Администратор" },
    update: {},
    create: { name: "Администратор" },
  });
  await prisma.position.upsert({
    where: { name: "Ресепшн" },
    update: {},
    create: { name: "Ресепшн" },
  });

  return { renamed: "Администратор", created: "Ресепшн" };
}
