"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { MapPin, Star, Send, ShieldCheck, Check } from "lucide-react";
import type { RecommendedCandidate } from "@/lib/domain/geo-matching";
import { inviteRecommendedWorker } from "../actions";

interface Props {
  shiftId: string;
  shiftAddress: string;
  agencyCandidates: RecommendedCandidate[];
  selfRegisteredCandidates: RecommendedCandidate[];
}

export function ShiftRecommendations({
  shiftId,
  shiftAddress,
  agencyCandidates,
  selfRegisteredCandidates,
}: Props) {
  const [tab, setTab] = useState<"agency" | "self_reg">(
    agencyCandidates.length > 0 ? "agency" : "self_reg",
  );
  const [sentMap, setSentMap] = useState<Record<string, "agency_notified" | "invited">>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function handleInvite(workerId: string, source: string) {
    setPendingId(workerId);
    const fd = new FormData();
    fd.set("shiftId", shiftId);
    fd.set("workerId", workerId);
    fd.set("source", source);
    startTransition(async () => {
      try {
        const res = await inviteRecommendedWorker(fd);
        if (res?.ok && (res.kind === "agency_notified" || res.kind === "invited")) {
          const sentKind = res.kind;
          setSentMap((prev) => ({ ...prev, [workerId]: sentKind }));
        }
      } finally {
        setPendingId((curr) => (curr === workerId ? null : curr));
      }
    });
  }

  if (agencyCandidates.length === 0 && selfRegisteredCandidates.length === 0) {
    return null;
  }

  const list = tab === "agency" ? agencyCandidates : selfRegisteredCandidates;

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.01em] text-[#111111]">
            Подходящие сотрудники рядом
          </h2>
          <p className="text-xs font-light text-black/50 mt-0.5 inline-flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-[#5250F7]" />
            Подбор по адресу объекта: {shiftAddress}
          </p>
        </div>
      </div>

      {/* Плоские underline-табы без вложенных пилюль */}
      <div className="flex items-center gap-6 border-b border-black/[0.08] overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab("agency")}
          className={`inline-flex items-center gap-1.5 pb-2.5 text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
            tab === "agency"
              ? "border-[#111111] text-[#111111] font-medium"
              : "border-transparent text-black/45 hover:text-[#111111]"
          }`}
        >
          <span>Из аккредитованных агентств</span>
          <span className="text-xs tabular-nums text-black/40">{agencyCandidates.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("self_reg")}
          className={`inline-flex items-center gap-1.5 pb-2.5 text-sm -mb-px border-b-2 transition-colors whitespace-nowrap ${
            tab === "self_reg"
              ? "border-[#111111] text-[#111111] font-medium"
              : "border-transparent text-black/45 hover:text-[#111111]"
          }`}
        >
          <span>Зарегистрировались сами</span>
          <span className="text-xs tabular-nums text-[#5250F7]">
            {selfRegisteredCandidates.length}
          </span>
        </button>
      </div>

      {list.length === 0 ? (
        <div className="rounded-[20px] bg-[#F4F4F5] py-10 px-6 text-center text-sm font-light text-black/55">
          {tab === "agency"
            ? "Свободных кандидатов из аккредитованных агентств на это время пока нет."
            : "Свободных самостоятельных исполнителей рядом с объектом пока нет."}
        </div>
      ) : (
        <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
          <div className="hidden md:grid grid-cols-[1.8fr_1.5fr_1fr_0.8fr_0.9fr] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
            <span>Сотрудник</span>
            <span>Адрес проживания</span>
            <span>Документы и статус</span>
            <span>Рейтинг</span>
            <span className="text-right">Действие</span>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {list.map((c) => (
              <div
                key={c.id}
                className="grid grid-cols-1 md:grid-cols-[1.8fr_1.5fr_1fr_0.8fr_0.9fr] gap-3 items-center px-5 py-3.5 hover:bg-[#FAFAFB] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Link
                    href={`/worker/${c.id}?fromShift=${shiftId}`}
                    className={`w-9 h-9 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 hover:opacity-85 transition-opacity ${
                      c.source === "SELF_REGISTERED"
                        ? "bg-[#ECFCCB] text-[#3F6212]"
                        : "bg-[#EEF2FF] text-[#4338CA]"
                    }`}
                  >
                    {c.initials}
                  </Link>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Link
                        href={`/worker/${c.id}?fromShift=${shiftId}`}
                        className="font-medium text-sm text-[#111111] truncate hover:text-[#4F46E5] hover:underline"
                      >
                        {c.name}
                      </Link>
                      {c.isTop && (
                        <span className="px-1.5 py-0.5 rounded bg-[#ECFCCB] text-[#3F6212] text-[10px] font-semibold">
                          Топ
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-light text-black/50 truncate">
                      {c.agencyName ? `Агентство: ${c.agencyName}` : "Самозанятый / прямой исполнитель"}
                      {c.positions.length > 0 ? ` · ${c.positions.slice(0, 2).join(", ")}` : ""}
                    </div>
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-xs text-[#111111] truncate">
                    <MapPin className="w-3.5 h-3.5 text-[#5250F7] shrink-0" />
                    <span className="truncate">{c.homeAddress || c.city || "Адрес не указан"}</span>
                  </div>
                  {c.distanceLabel && (
                    <span className="inline-flex mt-0.5 px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[#4338CA] text-[10px] font-semibold tabular-nums">
                      {c.distanceLabel} от объекта
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {c.sbStatus === "APPROVED" && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#A3D133] text-[#1A2E05]">
                      <ShieldCheck className="w-3 h-3" /> СБ ок
                    </span>
                  )}
                  {c.hasMedBook && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#ECFCCB] text-[#3F6212]">
                      ЛМК
                    </span>
                  )}
                  {(c.npdStatus === "ACTIVE" || c.hasJump) && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                      {c.hasJump ? "Jump · НПД" : "НПД"}
                    </span>
                  )}
                </div>

                <div>
                  {c.avgRating !== null ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-[#ECFCCB] text-[#3F6212] tabular-nums">
                      <Star className="w-3 h-3 fill-current" />
                      {c.avgRating.toFixed(1)}
                    </span>
                  ) : (
                    <span className="text-xs font-light text-black/35">Новый</span>
                  )}
                </div>

                <div className="md:text-right">
                  {c.alreadyApplied ? (
                    <span className="inline-flex px-3 py-1 rounded-full text-[11px] font-medium bg-black/[0.06] text-black/55">
                      Уже в заявках
                    </span>
                  ) : sentMap[c.id] === "agency_notified" ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-medium bg-[#ECFCCB] text-[#3F6212]">
                      <Check className="w-3 h-3" />
                      Запрос в агентство отправлен
                    </span>
                  ) : sentMap[c.id] === "invited" ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-medium bg-[#EEF2FF] text-[#4338CA]">
                      <Check className="w-3 h-3" />
                      Приглашение отправлено
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={pendingId === c.id}
                      onClick={() => handleInvite(c.id, c.source)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-3.5 py-1.5 text-xs font-medium hover:bg-[#2C2C2E] transition-colors disabled:opacity-55"
                    >
                      <Send className="w-3 h-3" />
                      {pendingId === c.id ? "Отправляем…" : "Пригласить"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
