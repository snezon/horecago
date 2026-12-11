import Link from "next/link";
import { MapPin, Wallet, Building2, Calendar, Users, Flame, Lock } from "lucide-react";
import { seatsLabelForWorker } from "@/lib/domain/seats";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";
import { urgency } from "@/lib/domain/feed-days";
import { gradeMeta } from "@/lib/domain/grades";

export interface ShiftCardData {
  id: string;
  title: string;
  address: string;
  payment: number;
  paymentNote: string | null;
  headcount: number;
  hiredCount: number;
  kind: string;
  requiredGrade?: string | null;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
  position: { name: string };
  org?: { name: string } | null;
  hr: { hrProfile: { hotelName: string } | null };
  distanceLabel?: string | null;
  gradeLockedLabel?: string | null;
}

/**
 * Карточка смены. Одна на ленту и на главную: раньше разметка была
 * скопирована дважды и расходилась при каждой правке.
 */
export function ShiftCard({ shift, now }: { shift: ShiftCardData; now: Date }) {
  const urg = urgency(shift, now);
  const reqGrade = gradeMeta(shift.requiredGrade);
  return (
    <Link href={`/shift/${shift.id}`} className="card-interactive block h-full cursor-pointer">
      <div className="flex items-start justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="badge-neutral">{shift.position.name}</span>
          {reqGrade && (
            <span className="inline-flex items-center rounded-full bg-[#EEF2FF] text-[#4338CA] px-2.5 py-0.5 text-[11px] font-medium">
              {reqGrade.shortLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {urg === "SOON" && (
            <span className="badge-warning">
              <Flame className="w-3 h-3" /> Скоро
            </span>
          )}
          {urg === "ONGOING" && (
            <span className="badge-warning">
              <Flame className="w-3 h-3" /> Идёт сейчас
            </span>
          )}
          <span className="badge-warning">
            <Users className="w-3 h-3" /> {seatsLabelForWorker(shift.headcount, shift.hiredCount)}
          </span>
        </div>
      </div>

      <h3 className="font-semibold text-lg text-ink-900 leading-snug mb-3">{shift.title}</h3>

      <div className="space-y-1.5 text-sm">
        <div className="flex items-center gap-2 text-ink-900 font-medium">
          <Calendar className="w-4 h-4 text-accent-500 shrink-0" />
          {whenSummary(shift)}
        </div>
        <div className="flex items-center gap-2 text-ink-900 font-semibold">
          <Wallet className="w-4 h-4 text-accent-500 shrink-0" />
          {paymentSummary(shift)} {shift.paymentNote ?? ""}
        </div>
        <div className="flex items-center gap-2 text-ink-700 pt-1">
          <Building2 className="w-4 h-4 text-ink-400 shrink-0" />
          <span className="truncate">{shift.org?.name || shift.hr.hrProfile?.hotelName}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-ink-500">
          <span className="flex items-center gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-ink-400 shrink-0" />
            <span className="truncate">{shift.address}</span>
          </span>
          {shift.distanceLabel && (
            <span className="shrink-0 px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[11px] font-medium">
              {shift.distanceLabel}
            </span>
          )}
        </div>
        {shift.gradeLockedLabel && (
          <div className="mt-2 pt-2 border-t border-black/[0.06] flex items-center gap-1.5 text-xs text-[#9D174D]">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>{shift.gradeLockedLabel}</span>
          </div>
        )}
      </div>
    </Link>
  );
}
