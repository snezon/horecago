export interface RepeatSource {
  positionId: number;
  requiredGrade?: string | null;
  title: string;
  description: string;
  payment: number;
  paymentNote: string | null;
  address: string;
  headcount: number;
  kind: string;
  workHoursPerDay: number | null;
  city: string | null;
  metro: string | null;
  requireMedBook: boolean;
  requireWorkPermit: boolean;
  autoHire: boolean;
  autoHireWindowMin: number;
  paysTravel: boolean;
  providesMeal: boolean;
  providesLodging: boolean;
}

/**
 * Поля для повторной публикации смены. Даты не переносим намеренно: одна
 * смена — одна дата и одно количество, потому что найм, отклик и закрытие
 * держатся на паре «смена и место». Повтор нужен как раз для другой даты.
 *
 * Счётчик нанятых и статус тоже не переносим: у новой смены своя жизнь.
 */
export function repeatDefaults(shift: RepeatSource): RepeatSource {
  return {
    positionId: shift.positionId,
    requiredGrade: shift.requiredGrade ?? null,
    title: shift.title,
    description: shift.description,
    payment: shift.payment,
    paymentNote: shift.paymentNote,
    address: shift.address,
    headcount: shift.headcount,
    kind: shift.kind,
    workHoursPerDay: shift.workHoursPerDay,
    city: shift.city,
    metro: shift.metro,
    requireMedBook: shift.requireMedBook,
    requireWorkPermit: shift.requireWorkPermit,
    autoHire: shift.autoHire,
    autoHireWindowMin: shift.autoHireWindowMin,
    paysTravel: shift.paysTravel,
    providesMeal: shift.providesMeal,
    providesLodging: shift.providesLodging,
  };
}
