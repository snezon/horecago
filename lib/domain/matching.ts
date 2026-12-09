import { isMedBookExpired } from "@/lib/domain/med-book";
import { sanitizeMetroInput, stationKey } from "@/lib/domain/metro-input";
import { cityKeyOf } from "@/lib/domain/city";

export type CriterionKey = "city" | "metro" | "medBook" | "workPermit";

export const CRITERIA_LABELS: Record<CriterionKey, string> = {
  city: "город",
  metro: "метро",
  medBook: "медкнижка",
  workPermit: "разрешение на работу",
};

export interface ShiftRequirements {
  city: string | null;
  metro: string | null;
  requireMedBook: boolean;
  requireWorkPermit: boolean;
  payment: number;
  shiftStart: Date;
}

export interface WorkerMatchProfile {
  city: string | null;
  metro: string | null;
  hasMedBook: boolean;
  medBookExpiresAt: Date | null;
  isRussianCitizen: boolean | null;
  hasWorkPermit: boolean;
  minPayment: number | null;
}

/**
 * Причины, по которым кандидат не подошёл, человеческими словами.
 *
 * Голая подпись условия («не хватает: медкнижка») читается двусмысленно —
 * то ли её нет, то ли она не нужна. Причина должна быть сказана словами.
 */
export function describeFailures(failed: CriterionKey[]): string[] {
  const texts: string[] = [];
  for (const key of failed) {
    switch (key) {
      case "city":
        texts.push("другой город");
        break;
      case "metro":
        texts.push("другие станции метро");
        break;
      case "medBook":
        texts.push("нет действующей медкнижки");
        break;
      case "workPermit":
        texts.push("нет гражданства РФ и разрешения на работу");
        break;
    }
  }
  return texts;
}

export interface MatchResult {
  matched: CriterionKey[];
  failed: CriterionKey[];
  fits: boolean;
}

function sameCity(a: string | null, b: string | null): boolean {
  const ka = cityKeyOf(a);
  const kb = cityKeyOf(b);
  return Boolean(ka && kb && ka === kb);
}

function stationsOverlap(shiftMetro: string, workerMetro: string): boolean {
  const wanted = new Set(sanitizeMetroInput(shiftMetro).map(stationKey));
  return sanitizeMetroInput(workerMetro).some((s) => wanted.has(stationKey(s)));
}

/**
 * Насколько работник отвечает условиям смены. Условие, которого заказчик не
 * задал, не учитывается вовсе — иначе смена без требований считалась бы
 * «совпавшей на ноль из пяти» и порядок отбора терял смысл.
 *
 * Ожидаемая ставка работника условием не является: в подбор он попадает
 * только через отклик, а откликнуться — значит согласиться на названную
 * оплату. Отсеивать согласившегося по его же прежним ожиданиям бессмысленно.
 */
export function matchShift(
  shift: ShiftRequirements,
  worker: WorkerMatchProfile,
): MatchResult {
  const matched: CriterionKey[] = [];
  const failed: CriterionKey[] = [];
  const check = (key: CriterionKey, ok: boolean) =>
    (ok ? matched : failed).push(key);

  if (shift.city?.trim()) check("city", sameCity(shift.city, worker.city));

  if (shift.metro?.trim()) {
    check("metro", stationsOverlap(shift.metro, worker.metro ?? ""));
  }

  if (shift.requireMedBook) {
    check(
      "medBook",
      worker.hasMedBook &&
        !isMedBookExpired(worker.medBookExpiresAt, shift.shiftStart),
    );
  }

  // Гражданину РФ разрешение на работу не нужно вовсе: раньше условие
  // «нужно разрешение» молча выбрасывало именно граждан.
  if (shift.requireWorkPermit) {
    check("workPermit", worker.isRussianCitizen === true || worker.hasWorkPermit);
  }

  return { matched, failed, fits: failed.length === 0 };
}
