"use client";

import { Mail } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ConfirmForm } from "@/components/ui/ConfirmForm";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { remindPendingWorker, removeAgencyWorker } from "./actions";
import type { PendingRepresentationRow } from "./types";

export function PendingConsentModal({
  pending,
  onClose,
  onSubmitting,
}: {
  pending: PendingRepresentationRow | null;
  onClose: () => void;
  onSubmitting: () => void;
}) {
  return (
    <Modal
      open={Boolean(pending)}
      onClose={onClose}
      maxWidthClass="max-w-md"
      headerLeft={
        pending ? (
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#EEF2FF] text-[#4338CA] text-sm font-semibold flex items-center justify-center shrink-0">
              {pending.initials}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-medium text-[#111111] truncate">{pending.name}</h2>
              {pending.maskedPhone && (
                <p className="text-xs font-light text-black/55">{pending.maskedPhone}</p>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {pending && (
        <>
          <div className="rounded-2xl bg-[#FEF3C7]/60 border border-[#F59E0B]/20 px-4 py-3 text-xs text-[#78350F] leading-relaxed space-y-1.5">
            <div className="font-medium">Ждёт согласия сотрудника (152-ФЗ)</div>
            <p>
              Этот человек уже зарегистрирован в Horeca.tech. По закону о персональных данных его
              карточка, паспорт и редактирование откроются в «Базе агентства», как только он
              подтвердит запрос в своём личном кабинете (раздел «Профиль»).
            </p>
          </div>

          <div className="text-xs font-light text-black/50">
            Запрос отправлен: <span className="text-[#111111]">{pending.createdAtLabel}</span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-black/[0.06]">
            <ConfirmForm
              action={removeAgencyWorker}
              confirmMessage={`Удалить запрос для «${pending.name}»?`}
              hiddenFields={{ workerId: pending.workerId }}
              buttonLabel="Отменить запрос"
              pendingLabel="Отменяем…"
              onConfirmed={onSubmitting}
              buttonClassName="rounded-full border border-black/[0.12] px-4 py-2 text-xs font-medium text-black/65 hover:text-[#BE123C] hover:border-[#BE123C]/30 transition-colors"
            />
            <form action={remindPendingWorker} onSubmit={onSubmitting}>
              <input type="hidden" name="workerId" value={pending.workerId} />
              <SubmitButton
                pendingLabel="Отправляем…"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55"
              >
                <Mail className="w-3.5 h-3.5" />
                Напомнить сотруднику
              </SubmitButton>
            </form>
          </div>
        </>
      )}
    </Modal>
  );
}
