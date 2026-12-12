"use client";

import { useState } from "react";
import { SubmitButton } from "@/app/_components/SubmitButton";

interface ConfirmFormProps {
  action: (formData: FormData) => void | Promise<void>;
  confirmMessage: string;
  hiddenFields: Record<string, string>;
  buttonLabel: React.ReactNode;
  pendingLabel?: string;
  buttonClassName?: string;
  formClassName?: string;
  onConfirmed?: () => void;
}

/**
 * Безопасная 2-шаговая обёртка для деструктивных Server Action форм.
 * Не использует нативный window.confirm() (который блокируется в Telegram/MAX WebView).
 * Колбэк onConfirmed вызывается при подтверждении непосредственно перед запуском action
 * (поскольку Server Action может вызвать redirect()).
 */
export function ConfirmForm({
  action,
  confirmMessage,
  hiddenFields,
  buttonLabel,
  pendingLabel = "Выполняем…",
  buttonClassName = "text-xs text-black/45 hover:text-[#BE123C] transition-colors",
  formClassName = "",
  onConfirmed,
}: ConfirmFormProps) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <div className={formClassName}>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={buttonClassName}
        >
          {buttonLabel}
        </button>
      </div>
    );
  }

  return (
    <form
      action={async (fd) => {
        onConfirmed?.();
        try {
          await action(fd);
        } finally {
          setConfirming(false);
        }
      }}
      className={`inline-flex flex-wrap items-center gap-2 ${formClassName}`}
    >
      {Object.entries(hiddenFields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <span className="text-[11px] text-[#9F1239] max-w-[260px] leading-snug">
        {confirmMessage}
      </span>
      <SubmitButton
        pendingLabel={pendingLabel}
        className="rounded-full bg-[#BE123C] hover:bg-[#9F1239] text-white px-3 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-55"
      >
        Подтвердить
      </SubmitButton>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className="rounded-full border border-black/15 bg-white px-2.5 py-1 text-[11px] text-black/65 hover:text-[#111111] whitespace-nowrap shrink-0"
      >
        Отмена
      </button>
    </form>
  );
}
