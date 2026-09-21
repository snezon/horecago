"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Поле города с подсказками DaData.
 *
 * Одно на весь продукт: анкету соискателя, профиль заказчика, агентство и все
 * фильтры. Пока подсказки были только у соискателя, остальные вводили город
 * руками — и «москва», «г. Москва» и «Москва» переставали находить друг друга.
 *
 * Ввести город руками по-прежнему можно: в стране больше тысячи населённых
 * пунктов, и справочник всегда чуть отстаёт.
 */
export function CitySelect({
  name = "city",
  label = "Город",
  defaultValue = "",
  placeholder = "Москва",
  onCityChange,
}: {
  name?: string;
  label?: string | null;
  defaultValue?: string;
  placeholder?: string;
  onCityChange?: (city: string) => void;
}) {
  const [city, setCity] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  function pick(value: string) {
    setCity(value);
    setOpen(false);
    onCityChange?.(value);
  }

  useEffect(() => {
    const q = city.trim();
    if (!open || !q) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/suggest/city?q=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { cities?: string[] };
        setSuggestions((data.cities ?? []).filter((c) => c !== q));
      } catch {
        setSuggestions([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [city, open]);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  return (
    <div ref={boxRef}>
      {label && <label className="label">{label}</label>}
      <div className="relative">
        <input
          name={name}
          className="input"
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setOpen(true);
            onCityChange?.(e.target.value);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && suggestions[0]) {
              e.preventDefault();
              pick(suggestions[0]);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
        />
        {open && suggestions.length > 0 && (
          <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-ink-200 rounded-lg shadow-lg overflow-hidden">
            {suggestions.map((c) => (
              <li key={c}>
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-sm text-ink-900 hover:bg-ink-50"
                  onClick={() => pick(c)}
                >
                  {c}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
