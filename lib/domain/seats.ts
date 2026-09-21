/** Русское склонение по числу: 1 место, 2 места, 5 мест. */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** Свободных мест. Перенабор не уводит счётчик в минус. */
export function seatsLeft(headcount: number, hiredCount: number): number {
  return Math.max(0, headcount - hiredCount);
}

/** Соискателю важно, сколько мест ещё свободно. */
export function seatsLabelForWorker(headcount: number, hiredCount: number): string {
  const left = seatsLeft(headcount, hiredCount);
  return `Осталось ${left} ${plural(left, "место", "места", "мест")}`;
}
