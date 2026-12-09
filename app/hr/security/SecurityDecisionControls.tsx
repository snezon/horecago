"use client";

import { useState } from "react";
import { ShieldCheck, RotateCcw, Ban, X } from "lucide-react";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { setSecurityStatus, setWorkerListStatus } from "./actions";

interface Props {
  workerId: string;
  sbStatus: string;
  listStatus: string;
  currentTab: string;
}

export function SecurityDecisionControls({
  workerId,
  sbStatus,
  listStatus,
  currentTab,
}: Props) {
  const [mode, setMode] = useState<"NONE" | "REVISION" | "REJECTED">("NONE");
  const [reason, setReason] = useState("");

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <form action={setSecurityStatus}>
          <input type="hidden" name="workerId" value={workerId} />
          <input type="hidden" name="sbStatus" value="APPROVED" />
          <input type="hidden" name="returnTab" value={currentTab} />
          <SubmitButton className="inline-flex items-center gap-1.5 rounded-full bg-[#A3D133] hover:bg-[#93C028] text-[#1A2E05] px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-55">
            <ShieldCheck className="w-3.5 h-3.5" />
            {sbStatus === "APPROVED" ? "Допущен СБ" : "Допустить СБ"}
          </SubmitButton>
        </form>

        <button
          type="button"
          onClick={() => {
            setMode((prev) => (prev === "REVISION" ? "NONE" : "REVISION"));
            setReason("");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
            mode === "REVISION"
              ? "bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]"
              : "bg-white border-black/[0.12] text-[#92400E] hover:bg-[#FEF3C7]/50"
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Отклонить (доработка)
        </button>

        <button
          type="button"
          onClick={() => {
            setMode((prev) => (prev === "REJECTED" ? "NONE" : "REJECTED"));
            setReason("");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
            mode === "REJECTED"
              ? "bg-[#FFF1F2] border-[#E11D48] text-[#BE123C]"
              : "bg-white border-black/[0.12] text-[#BE123C] hover:bg-[#FFF1F2]"
          }`}
        >
          <Ban className="w-3.5 h-3.5" />
          Не допущен (блок)
        </button>

        {listStatus === "BLACKLIST" && (
          <form action={setWorkerListStatus}>
            <input type="hidden" name="workerId" value={workerId} />
            <input type="hidden" name="returnTab" value={currentTab} />
            <input type="hidden" name="listStatus" value="NONE" />
            <SubmitButton className="rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-black/[0.04] transition-colors">
              Снять из ЧС
            </SubmitButton>
          </form>
        )}

        <form action={setWorkerListStatus}>
          <input type="hidden" name="workerId" value={workerId} />
          <input type="hidden" name="returnTab" value={currentTab} />
          <input
            type="hidden"
            name="listStatus"
            value={listStatus === "TOP" ? "NONE" : "TOP"}
          />
          <button className="rounded-full px-3 py-1.5 text-xs text-black/60 hover:bg-black/[0.05] transition-colors">
            {listStatus === "TOP" ? "Убрать из Топа" : "В Топ"}
          </button>
        </form>
      </div>

      {mode !== "NONE" && (
        <form
          action={setSecurityStatus}
          className={`rounded-2xl p-3.5 border space-y-2.5 ${
            mode === "REVISION"
              ? "bg-[#FEF3C7]/45 border-[#F59E0B]/30"
              : "bg-[#FFF1F2]/70 border-[#E11D48]/25"
          }`}
        >
          <input type="hidden" name="workerId" value={workerId} />
          <input type="hidden" name="sbStatus" value={mode} />
          <input type="hidden" name="returnTab" value={currentTab} />

          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-[#111111]">
                {mode === "REVISION"
                  ? "Отклонить на доработку (можно подать повторно)"
                  : "Не допущен СБ (финальный блок на объект)"}
              </div>
              <p className="text-[11px] font-light text-black/60 mt-0.5">
                {mode === "REVISION"
                  ? "Агентство увидит причину, исправит документы и сможет снова подать кандидата на смену."
                  : "Кандидат будет окончательно заблокирован для всех смен вашего отеля. Уведомление уйдёт только агентству (152-ФЗ)."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMode("NONE")}
              className="p-1 rounded-full text-black/45 hover:text-[#111111]"
              aria-label="Отменить"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              name="sbReason"
              required={mode === "REVISION"}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                mode === "REVISION"
                  ? "Укажите причину (например: нет скана паспорта / просрочена ЛМК) *"
                  : "Причина недопуска (опционально, для журнала СБ и агентства)"
              }
              className="input !text-xs !py-2 flex-1 bg-white"
            />
            <SubmitButton
              className={`rounded-full px-4 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors disabled:opacity-55 ${
                mode === "REVISION"
                  ? "bg-[#D97706] hover:bg-[#B45309]"
                  : "bg-[#BE123C] hover:bg-[#9F1239]"
              }`}
            >
              {mode === "REVISION" ? "Вернуть на доработку" : "Подтвердить недопуск"}
            </SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}
