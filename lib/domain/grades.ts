export type WorkerGrade = "NOVICE" | "EXPERIENCED" | "PRO";

export interface GradeOption {
  value: WorkerGrade;
  label: string;
  experience: string;
  fullLabel: string;
  shortLabel: string;
  rank: number;
}

export const WORKER_GRADES: readonly GradeOption[] = [
  {
    value: "NOVICE",
    label: "Новичок",
    experience: "до 1 года",
    fullLabel: "Новичок (опыт до 1 года)",
    shortLabel: "Новичок · до 1 года",
    rank: 1,
  },
  {
    value: "EXPERIENCED",
    label: "Опытный",
    experience: "1–3 года",
    fullLabel: "Опытный (опыт 1–3 года)",
    shortLabel: "Опытный · 1–3 года",
    rank: 2,
  },
  {
    value: "PRO",
    label: "Профи",
    experience: "свыше 3 лет",
    fullLabel: "Профи (опыт свыше 3 лет)",
    shortLabel: "Профи · 3+ года",
    rank: 3,
  },
] as const;

const BY_VALUE = new Map<string, GradeOption>(WORKER_GRADES.map((g) => [g.value, g]));

export function parseWorkerGrade(raw: unknown): WorkerGrade | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toUpperCase();
  if (key === "NOVICE" || key === "EXPERIENCED" || key === "PRO") return key;
  return null;
}

export function gradeMeta(grade: string | null | undefined): GradeOption | null {
  if (!grade) return null;
  return BY_VALUE.get(grade.trim().toUpperCase()) ?? null;
}

export function gradeRank(grade: string | null | undefined): number {
  return gradeMeta(grade)?.rank ?? 0;
}

export type GradeEligibilityResult = {
  allowed: boolean;
  reason: "OK" | "MISSING_SKILL" | "GRADE_TOO_LOW";
  required: GradeOption | null;
  current: GradeOption | null;
};

/**
 * Проверка допуска исполнителя к смене по минимальному уровню опыта:
 * - Профи (3) может откликнуться на Профи, Опытного и Новичка.
 * - Опытный (2) может откликнуться на Опытного и Новичка.
 * - Новичок (1) может откликнуться только на Новичка.
 * - Если у смены грейд не задан (`null`) — ограничений нет.
 * - Если у смены грейд задан, но у исполнителя не указана эта специальность в профиле — отклик закрыт.
 */
export function checkGradeEligibility(
  requiredGrade: string | null | undefined,
  workerSkillGrade: string | null | undefined,
): GradeEligibilityResult {
  const required = gradeMeta(requiredGrade);
  const current = gradeMeta(workerSkillGrade);
  if (!required) {
    return { allowed: true, reason: "OK", required: null, current };
  }
  if (!current) {
    return { allowed: false, reason: "MISSING_SKILL", required, current: null };
  }
  if (current.rank < required.rank) {
    return { allowed: false, reason: "GRADE_TOO_LOW", required, current };
  }
  return { allowed: true, reason: "OK", required, current };
}
