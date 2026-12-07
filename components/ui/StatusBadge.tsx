export type SbBadgeState = "APPROVED" | "REVISION" | "PENDING" | "BLOCKED" | "NONE";

export function sbPillMeta(state: SbBadgeState): { label: string; cls: string } {
  switch (state) {
    case "APPROVED":
      return { label: "Допущен СБ", cls: "bg-[#A3D133] text-[#1A2E05]" };
    case "REVISION":
      return { label: "Доработка СБ", cls: "bg-[#FEF3C7] text-[#92400E]" };
    case "BLOCKED":
      return { label: "Не допущен", cls: "bg-[#FBCFE8] text-[#9D174D]" };
    case "PENDING":
      return { label: "На проверке СБ", cls: "bg-[#FEF3C7] text-[#92400E]" };
    default:
      return { label: "Не проверялся", cls: "bg-black/[0.06] text-black/60" };
  }
}

export function sbStateFromClearance(
  sbStatus: string,
  listStatus?: string | null,
): SbBadgeState {
  if (sbStatus === "REJECTED" || listStatus === "BLACKLIST") return "BLOCKED";
  if (sbStatus === "REVISION") return "REVISION";
  if (sbStatus === "APPROVED") return "APPROVED";
  if (sbStatus === "PENDING") return "PENDING";
  return "NONE";
}

export function ratingBadgeClass(rating: number): string {
  if (rating >= 4.5) return "bg-[#ECFCCB] text-[#3F6212]";
  if (rating >= 3.5) return "bg-[#FEF3C7] text-[#92400E]";
  return "bg-[#FBCFE8] text-[#9D174D]";
}

export function SbStatusBadge({
  state,
  size = "sm",
}: {
  state: SbBadgeState;
  size?: "xs" | "sm";
}) {
  const pill = sbPillMeta(state);
  const sizeCls = size === "xs" ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]";
  return (
    <span
      className={`inline-flex rounded-full font-medium whitespace-nowrap ${sizeCls} ${pill.cls}`}
    >
      {pill.label}
    </span>
  );
}
