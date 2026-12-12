"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, AlertCircle, Pencil, ChevronUp, Wallet } from "lucide-react";

interface Props {
  defaultCollapsed: boolean;
  savedSignal?: string | null;
  summary: {
    fullName: string;
    phone: string | null;
    city: string | null;
    homeAddress: string | null;
    inn: string | null;
    birthDate: string | null;
    passportMasked: string | null;
    taxStatus: string | null;
    npdStatus: string | null;
    jumpContractorId: string | null;
    payoutReady: boolean;
    payoutMissing: string[];
    payoutSummary: string | null;
    skillsSummary: string[];
  };
  jumpNotice?: {
    status: "ok" | "fail" | null;
    message?: string | null;
  };
  children: ReactNode;
}

export function WorkerPersonalDataCard({
  defaultCollapsed,
  savedSignal,
  summary,
  jumpNotice,
  children,
}: Props) {
  const [editing, setEditing] = useState(!defaultCollapsed);
  const [justSaved, setJustSaved] = useState(Boolean(savedSignal));
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (savedSignal) {
      setEditing(false);
      setJustSaved(true);
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [savedSignal]);

  const hasJump = Boolean(summary.jumpContractorId);
  const taxBadge =
    summary.taxStatus === "IP"
      ? { label: "ИП", cls: "bg-[#EEF2FF] text-[#4338CA]" }
      : summary.npdStatus === "ACTIVE"
        ? { label: "НПД активен (ФНС)", cls: "bg-[#ECFCCB] text-[#3F6212]" }
        : summary.npdStatus === "INACTIVE"
          ? { label: "НПД не оформлен", cls: "bg-[#FEF3C7] text-[#92400E]" }
          : null;

  return (
    <section ref={cardRef} className="card space-y-4 scroll-mt-24">
      {justSaved && !editing && (
        <div className="rounded-xl bg-[#ECFCCB] border border-[#84CC16]/30 px-3.5 py-2.5 text-xs font-medium text-[#3F6212] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Данные профиля сохранены.</span>
        </div>
      )}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="section-title">Личные данные</h2>
            {hasJump ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ECFCCB] text-[#3F6212] text-xs font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Jump.Finance пройден, можете получать автовыплаты
              </span>
            ) : summary.inn ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                <AlertCircle className="w-3.5 h-3.5" />
                Jump.Finance не синхронизирован
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-black/60 text-xs font-medium">
                ИНН не указан
              </span>
            )}
            {taxBadge && (
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${taxBadge.cls}`}>
                {taxBadge.label}
              </span>
            )}
          </div>
          {jumpNotice?.status === "fail" && jumpNotice.message && (
            <p className="text-xs text-[#92400E]">
              Причина Jump.Finance: {jumpNotice.message}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#F4F4F5] transition-colors shrink-0"
        >
          {editing ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Свернуть
            </>
          ) : (
            <>
              <Pencil className="w-3.5 h-3.5" />
              Редактировать
            </>
          )}
        </button>
      </div>

      {!editing ? (
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
            <div>
              <div className="text-[11px] uppercase text-black/45">ФИО</div>
              <div className="font-medium text-[#111111]">{summary.fullName || "—"}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase text-black/45">Телефон</div>
              <div className="font-medium text-[#111111]">{summary.phone || "—"}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase text-black/45">Город и адрес</div>
              <div className="text-[#111111]">
                {(() => {
                  const city = (summary.city ?? "").trim();
                  const addr = (summary.homeAddress ?? "").trim();
                  if (!city && !addr) return "—";
                  if (!addr) return city;
                  if (!city) return addr;
                  if (addr.toLowerCase().includes(city.toLowerCase())) return addr;
                  return `${city} · ${addr}`;
                })()}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase text-black/45">ИНН (ИП или СЗ)</div>
              <div className="font-mono text-[#111111]">{summary.inn || "—"}</div>
            </div>
            {summary.passportMasked && (
              <div>
                <div className="text-[11px] uppercase text-black/45">Паспорт / дата рождения</div>
                <div className="text-[#111111]">
                  {summary.passportMasked}
                  {summary.birthDate ? ` · ${summary.birthDate}` : ""}
                </div>
              </div>
            )}
            <div className="sm:col-span-2">
              <div className="text-[11px] uppercase text-black/45">Автовыплаты (Jump.Finance)</div>
              {summary.payoutReady ? (
                <div className="font-medium text-[#111111]">
                  {summary.payoutSummary || "Реквизиты заполнены"}
                </div>
              ) : (
                <div className="text-xs text-[#92400E] mt-0.5">
                  Чтобы получать автовыплаты, дозаполните:{" "}
                  <b>{summary.payoutMissing.join(", ")}</b>
                </div>
              )}
            </div>
            {summary.skillsSummary.length > 0 && (
              <div className="sm:col-span-2">
                <div className="text-[11px] uppercase text-black/45 mb-1">Специальности и грейды</div>
                <div className="flex flex-wrap gap-1.5">
                  {summary.skillsSummary.map((s) => (
                    <span key={s} className="badge-neutral text-xs">
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs text-black/55">
              Баланс, история начислений и чеки доступны в разделе «Финансы».
            </span>
            <Link
              href="/finance"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4F46E5] hover:underline shrink-0"
            >
              <Wallet className="w-3.5 h-3.5" />
              Открыть «Мои финансы» →
            </Link>
          </div>
        </div>
      ) : (
        <div className="pt-1">{children}</div>
      )}
    </section>
  );
}
