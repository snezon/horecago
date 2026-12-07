"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerLeft?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Единая портальная модалка Horeca.tech:
 * - закрывается по Escape и клику на затемнение,
 * - не пропускает клики наружу,
 * - единая геометрия, тени и кнопка закрытия.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  headerLeft,
  maxWidthClass = "max-w-lg",
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/25 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-[24px] bg-white p-6 shadow-[0_24px_64px_rgba(0,0,0,0.16)] border border-black/[0.06] space-y-5`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || headerLeft) && (
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              {headerLeft}
              {title && <h2 className="text-xl font-medium text-[#111111]">{title}</h2>}
              {subtitle && <div className="text-xs font-light text-black/55 mt-1">{subtitle}</div>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-black/45 hover:text-[#111111] hover:bg-black/[0.05] shrink-0"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
