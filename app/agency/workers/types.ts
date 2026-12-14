import type { SbBadgeState } from "@/components/ui/StatusBadge";

export interface WorkerFeedbackItem {
  id: string;
  hotelName: string;
  shiftTitle: string;
  dateLabel: string;
  rating: number;
  note: string | null;
}

export interface AgencyWorkerClearanceItem {
  orgName: string;
  sbStatus: string;
  sbReason: string | null;
  listStatus: string;
}

export interface AgencyWorkerDocumentItem {
  id: string;
  kind: string;
  filename: string;
  url: string;
  expiresAtLabel: string | null;
}

export interface AgencyWorkerRow {
  id: string;
  name: string;
  initials: string;
  phone: string | null;
  email: string;
  city: string | null;
  homeAddress: string | null;
  homeLat: number | null;
  homeLng: number | null;
  metro: string | null;
  birthDate: string | null;
  inn: string | null;
  passportSeries: string | null;
  passportNumber: string | null;
  medBookNumber: string | null;
  primaryPositionId: number | null;
  skillIds: number[];
  positions: string[];
  hasMedBook: boolean;
  hasInn: boolean;
  hasPassport: boolean;
  taxStatus: "NPD" | "GPH_TK" | "IP" | "IP_NPD";
  npdStatus: string | null;
  hasJump: boolean;
  sbState: SbBadgeState;
  isTop: boolean;
  sbHotelsLabel: string | null;
  clearances: AgencyWorkerClearanceItem[];
  shiftsCount: number;
  avgRating: number | null;
  ratingsCount: number;
  noShows: number;
  lateCount: number;
  feedback: WorkerFeedbackItem[];
  documents: AgencyWorkerDocumentItem[];
}

export interface PendingRepresentationRow {
  id: string;
  workerId: string;
  name: string;
  initials: string;
  maskedPhone: string | null;
  createdAtLabel: string;
}

export interface AgencyInviteRow {
  id: string;
  email: string;
  status: string;
  deliveryStatus: string;
  deliveryError: string | null;
  createdAtLabel: string;
}
