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
  value,
  defaultValue = "",
  placeholder = "Москва",
  inputClassName = "input",
  required = false,
  onCityChange,
}: {
  name?: string;
  label?: string | null;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  inputClassName?: string;
  required?: boolean;
  onCityChange?: (city: string) => void;
}) {
  const isControlled = value !== undefined;
  const [innerCity, setInnerCity] = useState(defaultValue);
  const city = isControlled ? value : innerCity;
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const skipNextFetchRef = useRef(false);

  function pick(picked: string) {
    skipNextFetchRef.current = true;
    if (!isControlled) setInnerCity(picked);
    setOpen(false);
    setActiveIdx(-1);
    onCityChange?.(picked);
  }

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    const q = city.trim();
    if (!open || !q) {
      setSuggestions([]);
      setActiveIdx(-1);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/suggest/city?q=${encodeURIComponent(q)}`, {
          signal: ctrl.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { cities?: string[] };
        setSuggestions((data.cities ?? []).filter((c) => c !== q));
        setActiveIdx(-1);
      } catch {
        // ignore abort/network
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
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
          className={inputClassName}
          value={city}
          required={required}
          onChange={(e) => {
            if (!isControlled) setInnerCity(e.target.value);
            setOpen(true);
            onCityChange?.(e.target.value);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              return;
            }
            if (!open || suggestions.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((i) => (i + 1) % suggestions.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = suggestions[activeIdx >= 0 ? activeIdx : 0];
              if (chosen) pick(chosen);
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
        />
        {open && suggestions.length > 0 && (
          <ul className="absolute z-40 left-0 right-0 mt-1.5 rounded-2xl bg-white border border-black/[0.08] shadow-[0_12px_32px_rgba(0,0,0,0.12)] py-1 max-h-56 overflow-y-auto">
            {suggestions.map((c, idx) => (
              <li key={c}>
                <button
                  type="button"
                  className={`w-full text-left px-3.5 py-2 text-xs transition-colors ${
                    idx === activeIdx ? "bg-[#EEF2FF] text-[#111111]" : "text-[#111111] hover:bg-[#F4F4F5]"
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(c);
                  }}
                  onMouseEnter={() => setActiveIdx(idx)}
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
