"use client";

import { useCallback, useRef, useState } from "react";
import { ShiftWhenFields } from "./ShiftWhenFields";

interface Props {
  whenValues?: {
    kind?: string;
    date?: string;
    startTime?: string;
    endTime?: string;
    startDate?: string;
    endDate?: string;
    checkInTime?: string;
    workHoursPerDay?: number | null;
  };
  defaultHourlyRate?: number | null;
  defaultPayment?: number | null;
  defaultPaymentNote?: string | null;
}

export function ShiftScheduleAndPay({
  whenValues = {},
  defaultHourlyRate,
  defaultPayment,
  defaultPaymentNote,
}: Props) {
  const [hours, setHours] = useState<number>(8);
  const [hourlyRate, setHourlyRate] = useState<string>(
    defaultHourlyRate ? String(defaultHourlyRate) : "",
  );
  // При редактировании существующей смены сохраняем её исходную сумму, пока пользователь
  // сам не поменяет ставку или длительность — иначе ручная сумма молча перезапишется.
  const [manualPayment, setManualPayment] = useState<string>(
    defaultPayment && defaultPayment > 0 ? String(defaultPayment) : "",
  );
  const [isManual, setIsManual] = useState<boolean>(
    Boolean(defaultPayment && defaultPayment > 0),
  );

  // Храним предыдущие часы вне updater-функции setHours (безопасно при React StrictMode)
  const prevHoursRef = useRef<number | null>(null);
  const handleHoursChange = useCallback((nextHours: number) => {
    const prev = prevHoursRef.current;
    prevHoursRef.current = nextHours;
    setHours(nextHours);
    if (prev !== null && prev !== nextHours && nextHours > 0) {
      setIsManual(false);
    }
  }, []);

  const rateNum = Number(hourlyRate);
  const autoPayment =
    Number.isFinite(rateNum) && rateNum > 0 && hours > 0
      ? Math.round(rateNum * hours)
      : null;

  const displayedPayment = isManual
    ? manualPayment
    : autoPayment !== null
      ? String(autoPayment)
      : defaultPayment
        ? String(defaultPayment)
        : "";

  return (
    <>
      <ShiftWhenFields values={whenValues} onHoursChange={handleHoursChange} />

      <div className="grid sm:grid-cols-3 gap-4">
        <div>
          <label className="label">Целевая ставка, ₽/час</label>
          <input
            name="hourlyRate"
            type="number"
            min={0}
            step={1}
            className="input"
            placeholder="550"
            value={hourlyRate}
            onChange={(e) => {
              setHourlyRate(e.target.value);
              if (e.target.value.trim() !== "") {
                setIsManual(false);
              }
            }}
          />
        </div>
        <div>
          <label className="label">Итого за смену, ₽</label>
          <input
            name="payment"
            type="number"
            min={100}
            step={1}
            className="input"
            placeholder="Авто из ₽/ч"
            value={displayedPayment}
            onChange={(e) => {
              const next = e.target.value;
              setManualPayment(next);
              // Оставляем ручной режим даже при очистке поля, чтобы пользователь мог стереть сумму и ввести новую
              setIsManual(true);
            }}
          />
          {!isManual && autoPayment !== null && (
            <p className="text-[11px] text-black/50 mt-1 tabular-nums">
              Авто: {rateNum.toLocaleString("ru-RU")} ₽/ч × {hours} ч ={" "}
              <span className="font-medium text-[#111111]">
                {autoPayment.toLocaleString("ru-RU")} ₽
              </span>
            </p>
          )}
          {isManual && autoPayment !== null && (
            <p className="text-[11px] text-black/50 mt-1 flex items-center gap-1.5">
              <span>Задано вручную.</span>
              <button
                type="button"
                onClick={() => {
                  setIsManual(false);
                  setManualPayment("");
                }}
                className="text-[#4F46E5] underline underline-offset-2"
              >
                Пересчитать ({autoPayment.toLocaleString("ru-RU")} ₽)
              </button>
            </p>
          )}
        </div>
        <div>
          <label className="label">Доп. (опц.)</label>
          <input
            name="paymentNote"
            className="input"
            placeholder="форма, обед"
            defaultValue={defaultPaymentNote ?? ""}
          />
        </div>
      </div>
    </>
  );
}
