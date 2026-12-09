"use client";

import { useState } from "react";

/**
 * Форматирует российский номер телефона в единый вид `+7 (926) 123-45-67`.
 * - Если пользователь начинает с `9...` (например, `926`), автоматически подставляет `+7 (926)`.
 * - Если начинает с `8` или `7` — нормализует первую цифру в `+7`.
 * - При полном стирании возвращает пустую строку, чтобы не мешать удалять номер.
 */
export function formatRuPhone(raw: string): string {
  const digitsOnly = raw.replace(/\D/g, "");
  if (!digitsOnly) return "";

  let local = digitsOnly;
  if (local.startsWith("8") || local.startsWith("7")) {
    local = local.slice(1);
  }
  local = local.slice(0, 10);

  if (!local) {
    // Пользователь ввёл только "7" или "8" — покажем "+7 "
    return raw.trim() === "+" ? "" : "+7";
  }

  let formatted = "+7";
  if (local.length > 0) {
    formatted += ` (${local.slice(0, 3)}`;
  }
  if (local.length >= 3) {
    formatted += ")";
  }
  if (local.length > 3) {
    formatted += ` ${local.slice(3, 6)}`;
  }
  if (local.length > 6) {
    formatted += `-${local.slice(6, 8)}`;
  }
  if (local.length > 8) {
    formatted += `-${local.slice(8, 10)}`;
  }
  return formatted;
}

export function nextRuPhoneValue(prev: string, nextRaw: string): string {
  if (nextRaw.length < prev.length && nextRaw.replace(/\D/g, "") === prev.replace(/\D/g, "")) {
    const stripped = nextRaw.replace(/\D/g, "").slice(0, -1);
    return stripped.length <= 1 ? "" : formatRuPhone(stripped);
  }
  const nextDigits = nextRaw.replace(/\D/g, "");
  if (!nextDigits || (nextRaw.length < prev.length && (nextDigits === "7" || nextDigits === "8"))) {
    return "";
  }
  return formatRuPhone(nextRaw);
}

interface PhoneInputProps {
  name?: string;
  defaultValue?: string | null;
  required?: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
}

export function PhoneInput({
  name = "phone",
  defaultValue = "",
  required = false,
  placeholder = "+7 (926) 000-00-00",
  className = "input",
  id,
}: PhoneInputProps) {
  const [value, setValue] = useState<string>(() =>
    defaultValue ? formatRuPhone(defaultValue) : "",
  );

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const nextRaw = e.target.value;
    // Если пользователь стирает символ разделителя (пробел, скобку, дефис) —
    // удаляем предыдущую цифру, чтобы Backspace никогда не «залипал».
    if (nextRaw.length < value.length && nextRaw.replace(/\D/g, "") === value.replace(/\D/g, "")) {
      const stripped = nextRaw.replace(/\D/g, "").slice(0, -1);
      setValue(stripped.length <= 1 ? "" : formatRuPhone(stripped));
      return;
    }
    const nextDigits = nextRaw.replace(/\D/g, "");
    if (!nextDigits || (nextRaw.length < value.length && (nextDigits === "7" || nextDigits === "8"))) {
      setValue("");
      return;
    }
    setValue(formatRuPhone(nextRaw));
  }

  return (
    <input
      id={id}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      name={name}
      value={value}
      onChange={handleChange}
      required={required}
      placeholder={placeholder}
      className={className}
    />
  );
}
