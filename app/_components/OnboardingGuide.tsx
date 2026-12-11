"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  ArrowRight,
} from "lucide-react";

export interface GuideStep {
  id: string;
  title: string;
  description: string;
  done: boolean;
  href?: string;
  ctaLabel?: string;
}

export interface GuideShareAction {
  label: string;
  value: string;
  hint?: string;
}

interface Props {
  storageKey: string;
  badge: string;
  title: string;
  subtitle: string;
  steps: GuideStep[];
  shareActions?: GuideShareAction[];
  defaultCollapsed?: boolean;
  compactGrid?: boolean;
}

export function OnboardingGuide({
  storageKey,
  badge,
  title,
  subtitle,
  steps,
  shareActions = [],
  defaultCollapsed = false,
  compactGrid = false,
}: Props) {
  const completedCount = steps.filter((s) => s.done).length;
  const allDone = completedCount === steps.length && steps.length > 0;
  const [collapsed, setCollapsed] = useState(defaultCollapsed || allDone);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`guide_collapsed_${storageKey}`);
      if (saved === "1") setCollapsed(true);
      else if (saved === "0") setCollapsed(false);
    } catch {
      // ignore storage errors
    }
  }, [storageKey]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(`guide_collapsed_${storageKey}`, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const copyValue = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  const pct = steps.length > 0 ? Math.round((completedCount / steps.length) * 100) : 0;

  return (
    <section className="rounded-[24px] bg-[#F4F4F5] p-4 sm:p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5250F7] mb-1">
            <span>{badge}</span>
            <span className="text-black/35">·</span>
            <span className="text-black/55 tabular-nums">
              Выполнено {completedCount} из {steps.length}
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-medium text-[#111111] leading-snug">
            {title}
          </h2>
          {!collapsed && (
            <p className="text-xs sm:text-[13px] font-light text-black/55 mt-0.5 max-w-2xl">
              {subtitle}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          className="inline-flex items-center gap-1 rounded-full bg-white border border-black/[0.08] px-3 py-1.5 text-xs font-medium text-black/65 hover:text-[#111111] shrink-0 transition-colors"
        >
          <span>{collapsed ? "Показать инструкцию" : "Свернуть"}</span>
          {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Прогресс-бар */}
      <div className="h-1.5 rounded-full bg-black/[0.07] overflow-hidden">
        <div
          className="h-full rounded-full bg-[#5250F7] transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      {!collapsed && (
        <div className="space-y-3">
          <div className={compactGrid ? "grid sm:grid-cols-2 gap-2.5" : "grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5"}>
            {steps.map((step, idx) => (
              <div
                key={step.id}
                className={`rounded-[18px] p-3.5 flex flex-col justify-between gap-3 border transition-colors ${
                  step.done
                    ? "bg-white/75 border-black/[0.05]"
                    : "bg-white border-black/[0.08] shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-black/40 tabular-nums">
                      Шаг {idx + 1}
                    </span>
                    {step.done ? (
                      <CheckCircle2 className="w-4 h-4 text-[#4D7C0F] shrink-0" />
                    ) : (
                      <Circle className="w-4 h-4 text-black/20 shrink-0" />
                    )}
                  </div>
                  <div
                    className={`text-[13px] font-medium leading-snug ${
                      step.done ? "text-black/55 line-through" : "text-[#111111]"
                    }`}
                  >
                    {step.title}
                  </div>
                  <p className="text-[11px] font-light text-black/55 leading-relaxed">
                    {step.description}
                  </p>
                </div>

                {step.href && step.ctaLabel && (
                  <Link
                    href={step.href}
                    className={`inline-flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors self-start ${
                      step.done
                        ? "bg-[#F4F4F5] text-black/60 hover:text-[#111111]"
                        : "bg-[#111111] text-white hover:bg-[#2C2C2E]"
                    }`}
                  >
                    <span>{step.ctaLabel}</span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                )}
              </div>
            ))}
          </div>

          {shareActions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {shareActions.map((act) => {
                const isCopied = copiedKey === act.label;
                return (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => copyValue(act.label, act.value)}
                    className="inline-flex items-center gap-2 rounded-full bg-white border border-black/[0.08] px-3.5 py-1.5 text-xs hover:border-[#5250F7]/40 transition-colors"
                    title={act.hint || act.value}
                  >
                    <span className="font-light text-black/55">{act.label}:</span>
                    <span className="font-mono font-medium text-[#111111] max-w-[200px] truncate">
                      {act.value}
                    </span>
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-[#4D7C0F] shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#5250F7] shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
