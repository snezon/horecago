"use client";

import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

export function SubmitButton({
  children,
  pendingText = "Сохраняем…",
  pendingLabel,
  disabled = false,
  className = "btn-primary",
}: {
  children: React.ReactNode;
  pendingText?: string;
  pendingLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const { pending } = useFormStatus();
  const label = pendingLabel ?? pendingText;
  return (
    <button type="submit" disabled={pending || disabled} className={className}>
      {pending && <Loader2 className="w-4 h-4 animate-spin" />}
      {pending ? label : children}
    </button>
  );
}
