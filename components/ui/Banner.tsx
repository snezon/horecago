import { CheckCircle2 } from "lucide-react";

export type BannerTone = "success" | "error" | "warning" | "info";

const TONE_STYLES: Record<BannerTone, string> = {
  success: "bg-[#F4F4F5] text-[#111111]",
  error: "bg-[#F4F4F5] text-[#111111]",
  warning: "bg-[#F4F4F5] text-[#111111]",
  info: "bg-[#F4F4F5] text-[#111111]",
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
  return (
    <div
      className={`rounded-2xl px-4 py-3 text-sm flex items-center gap-2.5 ${TONE_STYLES[tone]} ${className}`}
    >
      {tone === "success" ? (
        <CheckCircle2 className="w-4 h-4 shrink-0 text-[#3F6212]" />
      ) : (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            tone === "error" ? "bg-[#111111]" : "bg-black/40"
          }`}
          aria-hidden="true"
        />
      )}
      <span className="min-w-0 text-black/80">{children}</span>
    </div>
  );
}
