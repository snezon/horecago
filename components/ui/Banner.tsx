import { CheckCircle2, AlertTriangle, Info } from "lucide-react";

export type BannerTone = "success" | "error" | "warning" | "info";

const TONE_STYLES: Record<BannerTone, string> = {
  success: "bg-[#ECFCCB] text-[#3F6212]",
  error: "bg-[#FFF1F2] text-[#9F1239]",
  warning: "bg-[#FEF3C7] text-[#92400E]",
  info: "bg-[#EEF2FF] text-[#3730A3]",
};

export function Banner({
  tone,
  children,
  className = "",
}: {
  tone: BannerTone;
  children: React.ReactNode;
  className?: string;
}) {
  const Icon =
    tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertTriangle;

  return (
    <div
      className={`rounded-[18px] px-4 py-3 text-sm flex items-center gap-2 ${TONE_STYLES[tone]} ${className}`}
    >
      <Icon className="w-4 h-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}
