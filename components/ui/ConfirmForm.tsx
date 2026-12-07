"use client";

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
 * Безопасная клиентская обёртка для деструктивных Server Action форм
 * (удаление сотрудника, подразделения, грейда, передача прав владельца).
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
  return (
    <form
      action={action}
      className={formClassName}
      onSubmit={(e) => {
        if (!confirm(confirmMessage)) {
          e.preventDefault();
          return;
        }
        onConfirmed?.();
      }}
    >
      {Object.entries(hiddenFields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton pendingLabel={pendingLabel} className={buttonClassName}>
        {buttonLabel}
      </SubmitButton>
    </form>
  );
}
