import { CalendarClock, AlertTriangle } from "lucide-react";
import { relativeDate, timeRange } from "@/lib/datetime";
import { clashesWith, type Commitment } from "@/lib/domain/commitments";

/**
 * Занятость соискателя на других сменах. Заказчику это нужно до найма:
 * согласие на две пересекающиеся смены — самая частая дорога к невыходу, а
 * увидеть её сегодня негде.
 *
 * Пересечение показываем отдельно и красным: это не «он занят вообще», а
 * «он физически не сможет прийти к вам».
 */
export function WorkerCommitments({
  commitments,
  shiftStart,
  shiftEnd,
  className = "",
}: {
  commitments: Commitment[];
  /** Окно смены — только там, где есть, с чем сравнивать. */
  shiftStart?: Date;
  shiftEnd?: Date;
  className?: string;
}) {
  if (commitments.length === 0) return null;

  const clash =
    shiftStart && shiftEnd ? clashesWith(commitments, shiftStart, shiftEnd) : false;
  const shown = commitments.slice(0, 3);
  const rest = commitments.length - shown.length;

  return (
    <div className={`text-xs ${className}`}>
      {clash ? (
        <div className="inline-flex items-center gap-1.5 text-red-600 font-medium mb-1">
          <AlertTriangle className="w-3.5 h-3.5" />
          Занят в это же время на другой смене
        </div>
      ) : (
        <div className="inline-flex items-center gap-1.5 text-ink-500 mb-1">
          <CalendarClock className="w-3.5 h-3.5" />
          Уже нанят на другие смены
        </div>
      )}
      <ul className="text-ink-600 space-y-0.5">
        {shown.map((c) => (
          <li key={c.shiftId}>
            {c.positionName} · {relativeDate(c.shiftStart)},{" "}
            {timeRange(c.shiftStart, c.shiftEnd)}
          </li>
        ))}
        {rest > 0 && <li className="text-ink-400">и ещё {rest}</li>}
      </ul>
    </div>
  );
}
