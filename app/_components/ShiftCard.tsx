import Link from "next/link";
import { MapPin, Wallet, Building2, Calendar, Users, Flame } from "lucide-react";
import { seatsLabelForWorker } from "@/lib/domain/seats";
import { whenSummary, paymentSummary } from "@/lib/domain/shift-summary";
import { urgency } from "@/lib/domain/feed-days";

export interface ShiftCardData {
  id: string;
  title: string;
  address: string;
  payment: number;
  paymentNote: string | null;
  headcount: number;
  hiredCount: number;
  kind: string;
  shiftStart: Date;
  shiftEnd: Date;
  workHoursPerDay: number | null;
  position: { name: string };
  hr: { hrProfile: { hotelName: string } | null };
}

/**
 * Карточка смены. Одна на ленту и на главную: раньше разметка была
 * скопирована дважды и расходилась при каждой правке.
 */
export function ShiftCard({ shift, now }: { shift: ShiftCardData; now: Date }) {
  return (
    <Link href={`/shift/${shift.id}`} className="card-interactive block h-full cursor-pointer">
      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
        <span className="badge-neutral">{shift.position.name}</span>
        <div className="flex items-center gap-1.5">
          {urgency(shift, now) === "SOON" && (
            <span className="badge-warning">
              <Flame className="w-3 h-3" /> Скоро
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
          <span className="truncate">{shift.hr.hrProfile?.hotelName}</span>
        </div>
        <div className="flex items-center gap-2 text-ink-500">
          <MapPin className="w-4 h-4 text-ink-400 shrink-0" />
          <span className="truncate">{shift.address}</span>
        </div>
      </div>
    </Link>
  );
}
