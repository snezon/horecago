"use client";

import { Pencil, Star } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ratingBadgeClass } from "@/components/ui/StatusBadge";
import type { AgencyWorkerRow } from "./types";

export function WorkerFeedbackModal({
  worker,
  onClose,
  onEdit,
}: {
  worker: AgencyWorkerRow | null;
  onClose: () => void;
  onEdit: (w: AgencyWorkerRow) => void;
}) {
  return (
    <Modal
      open={Boolean(worker)}
      onClose={onClose}
      maxWidthClass="max-w-md"
      title={worker?.name}
      subtitle={
        worker ? (
          <div className="flex items-center gap-2 mt-1 text-xs text-black/55">
            {worker.avgRating !== null && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${ratingBadgeClass(worker.avgRating)}`}
              >
                <Star className="w-3 h-3 fill-current" />
                {worker.avgRating.toFixed(1)}
              </span>
            )}
            <span>{worker.shiftsCount} смен</span>
            {worker.noShows > 0 && (
              <span className="text-[#BE123C]">· Невыходы: {worker.noShows}</span>
            )}
          </div>
        ) : undefined
      }
    >
      {worker && (
        <>
          {worker.feedback.length === 0 ? (
            <p className="text-sm font-light text-black/50 py-4 text-center">
              Отзывов от отелей пока нет.
            </p>
          ) : (
            <div className="space-y-3">
              {worker.feedback.map((f) => (
                <div
                  key={f.id}
                  className="rounded-2xl bg-[#FAFAFB] border border-black/[0.06] p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#111111] truncate">
                      {f.hotelName}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${ratingBadgeClass(f.rating)}`}
                    >
                      <Star className="w-2.5 h-2.5 fill-current" />
                      {f.rating}
                    </span>
                  </div>
                  <div className="text-[11px] font-light text-black/50">
                    {f.shiftTitle} · {f.dateLabel}
                  </div>
                  {f.note && (
                    <p className="text-xs text-black/75 leading-relaxed pt-0.5">{f.note}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-black/[0.06] flex justify-end">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(worker);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white px-4 py-2 text-xs font-medium hover:bg-[#2A2A2A] transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              Редактировать карточку
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
