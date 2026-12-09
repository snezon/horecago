import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { getHotelContext } from "@/lib/domain/permissions";
import { detectShiftAnomalies, parseBrunoXlsx } from "@/lib/domain/bruno";
import { plannedHoursOf } from "@/lib/domain/vms";
import { safeParseFormData } from "@/lib/validation/primitives";
import { checkRateLimit } from "@/lib/rate-limit";

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

function samePerson(a: string, b: string): boolean {
  const pa = normalizeName(a).split(" ").filter(Boolean).sort();
  const pb = normalizeName(b).split(" ").filter(Boolean).sort();
  if (pa.length === 0 || pb.length === 0) return false;
  // Одно слово («Иван») не должно матчиться с любым «Иван Петров» — требуем >=2 совпадающих слов или точное совпадение
  if (pa.length === 1 || pb.length === 1) {
    return pa.length === pb.length && pa[0] === pb[0];
  }
  return pa.every((token) => pb.includes(token)) || pb.every((token) => pa.includes(token));
}

function ymdMsk(d: Date): string {
  // Используем Europe/Moscow (UTC+3), чтобы ночные смены 00:00–02:59 МСК не уезжали на предыдущий день в UTC
  const msk = new Date(d.getTime() + 3 * 3_600_000);
  const y = msk.getUTCFullYear();
  const m = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(msk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export async function POST(req: Request) {
  const csrfDenied = verifySameOriginRequest(req);
  if (csrfDenied) return csrfDenied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (user.role !== "HR") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const ctx = await getHotelContext(user.id);
  if (!ctx || !ctx.can("TIMESHEET")) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rl = checkRateLimit({
    key: `import-bruno:${ctx.org.id}`,
    windowMs: 10 * 60_000,
    max: 20,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Слишком много загрузок Bruno. Попробуйте через несколько минут." },
      { status: 429 },
    );
  }

  const parsedForm = await safeParseFormData(req);
  if (!parsedForm.ok) return parsedForm.response;
  const formData = parsedForm.formData;
  const file = formData.get("file");
  const applyClean = String(formData.get("applyClean") ?? "") === "1";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Приложите выгрузку Bruno в формате .xlsx" }, { status: 400 });
  }
  if (file.size === 0 || file.size > 15 * 1024 * 1024) {
    return NextResponse.json({ error: "Файл Bruno не должен превышать 15 МБ" }, { status: 400 });
  }

  let parsed;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    // Проверка ZIP/XLSX magic bytes (PK\x03\x04) перед передачей в парсер (M-1)
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
      return NextResponse.json(
        { error: "Некорректный формат файла: требуется подлинный Excel .xlsx из Bruno." },
        { status: 400 },
      );
    }
    parsed = parseBrunoXlsx(buf);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Не удалось прочитать файл Bruno .xlsx" },
      { status: 400 },
    );
  }

  if (parsed.shifts.length === 0) {
    return NextResponse.json(
      { error: "В файле не найден лист «Смены сотрудников» со строками смен." },
      { status: 400 },
    );
  }

  // Подтягиваем подтверждённые смены отеля за диапазон дат из файла Bruno
  const isoDates = parsed.shifts.map((s) => s.dateIso).filter((d): d is string => Boolean(d)).sort();
  const parsedMin = isoDates[0] ? new Date(`${isoDates[0]}T00:00:00+03:00`) : new Date(0);
  const parsedMax = isoDates[isoDates.length - 1]
    ? new Date(`${isoDates[isoDates.length - 1]}T23:59:59+03:00`)
    : new Date();
  const minDate = Number.isNaN(parsedMin.getTime()) ? new Date(0) : parsedMin;
  const maxDate = Number.isNaN(parsedMax.getTime()) ? new Date() : parsedMax;

  const apps = await prisma.application.findMany({
    where: {
      status: "HIRED",
      shift: {
        orgId: ctx.org.id,
        status: { not: "CANCELLED" },
        shiftStart: { gte: minDate, lte: maxDate },
      },
    },
    include: { worker: true, shift: true },
  });

  let appliedCount = 0;
  const matchedRows = [];
  const usedAppIds = new Set<string>();
  const now = new Date();

  for (const row of parsed.shifts) {
    const candidates = apps.filter(
      (a) =>
        !usedAppIds.has(a.id) &&
        row.dateIso &&
        ymdMsk(a.shift.shiftStart) === row.dateIso &&
        a.worker.name &&
        samePerson(a.worker.name, row.employeeName),
    );
    // При неоднозначном совпадении (>1 смены в этот день) не перезаписываем случайную
    const match = candidates.length === 1 ? candidates[0] : undefined;

    // Пересчитываем аномалии с учётом плановой длительности найденной смены (OVER_PLANNED)
    const anomalies = match
      ? detectShiftAnomalies({
          actualMinutes: row.durationMinutes,
          plannedMinutes: Math.round(plannedHoursOf(match.shift) * 60),
          remarks: row.remarks,
          startLocation: row.startLocation,
          endLocation: row.endLocation,
        })
      : row.anomalies;

    const hasHardAnomaly = anomalies.some((an) => an.severity === "error");
    // FIN-8: резервируем слот смены только для строки без критической аномалии,
    // чтобы случайный 1-минутный пинг не блокировал нормальную 10-часовую строку того же сотрудника
    if (match && !hasHardAnomaly) {
      usedAppIds.add(match.id);
    }
    const isFutureShift = Boolean(match && match.shift.shiftStart.getTime() > now.getTime());

    let applied = false;
    // Не перезаписываем уже отмеченные (outcome), подтверждённые супервайзером, будущие или оплаченные смены
    const isLocked =
      !match ||
      isFutureShift ||
      match.outcome !== null ||
      match.supervisorConfirmedAt !== null ||
      match.payoutStatus === "PAID" ||
      match.payoutStatus === "PROCESSING";
    if (applyClean && !isLocked && !hasHardAnomaly) {
      const updated = await prisma.application.updateMany({
        where: {
          id: match.id,
          status: "HIRED",
          outcome: null,
          supervisorConfirmedAt: null,
          payoutStatus: { notIn: ["PAID", "PROCESSING"] },
        },
        data: {
          actualMinutes: row.durationMinutes,
          outcome: "SHOWED",
          outcomeAt: now,
          supervisorConfirmedAt: now,
          supervisorNote: `Импорт Bruno (${row.startTime}–${row.endTime}, ${row.startLocation})`,
          ...(match.payoutChannel === "JUMP_DIRECT" ? { payoutStatus: "READY" } : {}),
        },
      });
      if (updated.count > 0) {
        applied = true;
        appliedCount += 1;
      }
    }

    matchedRows.push({
      ...row,
      anomalies,
      matchedAppId: match?.id ?? null,
      matchedShiftTitle: match?.shift.title ?? null,
      applied,
      alreadyConfirmed: Boolean(match) && isLocked && !applied,
      applicable: Boolean(match) && !isLocked && !hasHardAnomaly && !applied,
    });
  }

  return NextResponse.json({
    ...parsed,
    shifts: matchedRows,
    matchedCount: matchedRows.filter((r) => Boolean(r.matchedAppId)).length,
    applicableCount: matchedRows.filter((r) => r.applicable).length,
    appliedCount,
  });
}
