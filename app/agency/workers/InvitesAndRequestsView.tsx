"use client";

import { Trash2 } from "lucide-react";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { deleteAgencyInvite, remindPendingWorker, removeAgencyWorker } from "./actions";
import type { AgencyInviteRow, PendingRepresentationRow } from "./types";

export function InvitesAndRequestsView({
  pendingRequests,
  invites,
  onSelectPending,
  onSubmitting,
}: {
  pendingRequests: PendingRepresentationRow[];
  invites: AgencyInviteRow[];
  onSelectPending: (req: PendingRepresentationRow) => void;
  onSubmitting: () => void;
}) {
  if (pendingRequests.length === 0 && invites.length === 0) {
    return (
      <div className="rounded-[20px] bg-[#F4F4F5] py-14 px-6 text-center">
        <p className="text-base font-medium text-[#111111] mb-1">
          Активных приглашений и запросов пока нет
        </p>
        <p className="text-sm font-light text-black/50 max-w-md mx-auto">
          Здесь отображаются только сотрудники, которым вы отправили приглашение по email или запрос
          на добавление в базу (152-ФЗ).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {pendingRequests.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
          <div className="hidden md:grid md:grid-cols-[1.6fr_1fr_1fr_auto] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
            <span>Сотрудник (уже есть в Horeca.tech)</span>
            <span>Запрос отправлен</span>
            <span>Статус</span>
            <span className="text-right">Действие</span>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                onClick={() => onSelectPending(req)}
                className="grid grid-cols-1 md:grid-cols-[1.6fr_1fr_1fr_auto] gap-3 items-center px-5 py-3.5 text-sm hover:bg-[#FAFAFB] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[#EEF2FF] text-[#4338CA] text-xs font-semibold flex items-center justify-center shrink-0">
                    {req.initials}
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-[#111111] hover:text-[#4F46E5] transition-colors truncate">
                      {req.name}
                    </div>
                    {req.maskedPhone && (
                      <div className="text-xs font-light text-black/50">{req.maskedPhone}</div>
                    )}
                  </div>
                </div>
                <span className="text-xs font-light text-black/50">{req.createdAtLabel}</span>
                <div>
                  <span className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FEF3C7] text-[#92400E]">
                    Ждёт согласия сотрудника
                  </span>
                </div>
                <div
                  className="flex items-center justify-end gap-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <form action={remindPendingWorker} onSubmit={onSubmitting}>
                    <input type="hidden" name="workerId" value={req.workerId} />
                    <button
                      type="submit"
                      className="text-xs font-medium text-[#4F46E5] hover:text-[#3730A3] transition-colors"
                    >
                      Напомнить
                    </button>
                  </form>
                  <ConfirmForm
                    action={removeAgencyWorker}
                    confirmMessage={`Удалить запрос для «${req.name}»?`}
                    hiddenFields={{ workerId: req.workerId }}
                    onConfirmed={onSubmitting}
                    buttonLabel={
                      <span className="inline-flex items-center gap-1">
                        <Trash2 className="w-3.5 h-3.5" />
                        Удалить
                      </span>
                    }
                    pendingLabel="…"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {invites.length > 0 && (
        <div className="rounded-[20px] bg-white border border-black/[0.08] shadow-[0_8px_28px_rgba(0,0,0,0.04)] overflow-hidden">
          <div className="hidden md:grid md:grid-cols-[1.5fr_0.9fr_0.9fr_auto] gap-3 bg-[#5250F7] px-5 py-3 text-[12px] font-medium text-white">
            <span>Email-приглашение</span>
            <span>Отправлено</span>
            <span>Статус</span>
            <span className="text-right">Действие</span>
          </div>
          <div className="divide-y divide-black/[0.05]">
            {invites.map((inv) => (
              <div
                key={inv.id}
                className="grid grid-cols-1 md:grid-cols-[1.5fr_0.9fr_0.9fr_auto] gap-2 md:gap-3 items-start md:items-center px-5 py-3.5 text-sm"
              >
                <span className="font-medium text-[#111111] truncate">{inv.email}</span>
                <span className="text-xs font-light text-black/50">{inv.createdAtLabel}</span>
                <div>
                  {inv.status !== "ACCEPTED" && inv.deliveryStatus === "FAILED" ? (
                    <span
                      className="inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFF1F2] text-[#9F1239]"
                      title={inv.deliveryError ?? undefined}
                    >
                      Ошибка отправки
                    </span>
                  ) : (
                    <span
                      className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-medium ${
                        inv.status === "ACCEPTED"
                          ? "bg-[#ECFCCB] text-[#3F6212]"
                          : "bg-[#FEF3C7] text-[#92400E]"
                      }`}
                    >
                      {inv.status === "ACCEPTED"
                        ? "Принято"
                        : inv.status === "EXPIRED"
                          ? "Просрочено"
                          : inv.status === "CANCELLED"
                            ? "Отклонено"
                            : "Ожидает"}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <ConfirmForm
                    action={deleteAgencyInvite}
                    confirmMessage={`Удалить приглашение для ${inv.email}?`}
                    hiddenFields={{ inviteId: inv.id }}
                    onConfirmed={onSubmitting}
                    buttonLabel={
                      <span className="inline-flex items-center gap-1">
                        <Trash2 className="w-3.5 h-3.5" />
                        Удалить
                      </span>
                    }
                    pendingLabel="…"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
