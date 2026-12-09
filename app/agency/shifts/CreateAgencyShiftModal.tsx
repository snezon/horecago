"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { SubmitButton } from "@/app/_components/SubmitButton";
import { createAgencyShift } from "./actions";

export interface CreateShiftHotelOption {
  id: string;
  name: string;
  departments: { id: string; name: string }[];
}

export interface CreateShiftPositionOption {
  id: number;
  name: string;
}

export function CreateAgencyShiftModal({
  open,
  defaultDate,
  partnerHotels,
  positions,
  bannerError,
  onClose,
  onSubmitting,
}: {
  open: boolean;
  defaultDate: string;
  partnerHotels: CreateShiftHotelOption[];
  positions: CreateShiftPositionOption[];
  bannerError?: string;
  onClose: () => void;
  onSubmitting: () => void;
}) {
  const [createHotelId, setCreateHotelId] = useState<string>(partnerHotels[0]?.id ?? "");
  const selectedCreateHotel =
    partnerHotels.find((h) => h.id === createHotelId) ?? partnerHotels[0];

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-lg"
      title="Новая смена"
      subtitle="Создайте смену для аккредитованного отеля — сразу сможете назначить сотрудников."
    >
      <form action={createAgencyShift} onSubmit={onSubmitting} className="space-y-4">
        {bannerError && (
          <div className="rounded-2xl bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
            {bannerError}
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Отель-клиент *
            </label>
            <select
              name="clientOrgId"
              required
              value={createHotelId}
              onChange={(e) => setCreateHotelId(e.target.value)}
              className="input !text-sm"
            >
              {partnerHotels.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Подразделение (ЦФО)
            </label>
            <select name="departmentId" className="input !text-sm">
              <option value="">Без подразделения</option>
              {(selectedCreateHotel?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Должность *</label>
            <select name="positionId" required className="input !text-sm">
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Название смены *
            </label>
            <input
              name="title"
              required
              placeholder="Официанты · Завтрак"
              className="input !text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Дата *</label>
            <input
              key={defaultDate}
              name="date"
              type="date"
              required
              defaultValue={defaultDate}
              className="input !text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Начало *</label>
            <input
              name="startTime"
              type="time"
              required
              defaultValue="09:00"
              className="input !text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">Конец *</label>
            <input
              name="endTime"
              type="time"
              required
              defaultValue="20:00"
              className="input !text-sm"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Сколько человек *
            </label>
            <input
              name="headcount"
              type="number"
              min={1}
              max={50}
              required
              defaultValue={2}
              className="input !text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-black/65 mb-1.5">
              Ставка, ₽/час *
            </label>
            <input
              name="hourlyRate"
              type="number"
              min={100}
              step={1}
              required
              defaultValue={600}
              className="input !text-sm"
            />
          </div>
        </div>

        <SubmitButton
          pendingLabel="Создаём…"
          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#111111] text-white py-2.5 text-sm font-medium hover:bg-[#2A2A2A] transition-colors disabled:opacity-55"
        >
          <Plus className="w-4 h-4" />
          Создать смену
        </SubmitButton>
      </form>
    </Modal>
  );
}
