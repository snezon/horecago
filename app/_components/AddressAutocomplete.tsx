"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin, Check, Loader2 } from "lucide-react";

interface SuggestionItem {
  value: string;
  city: string | null;
  metro: string | null;
  lat: number | null;
  lng: number | null;
}

interface Props {
  name?: string;
  latName?: string;
  lngName?: string;
  cityName?: string;
  city?: string;
  defaultCity?: string;
  value?: string;
  defaultValue?: string;
  lat?: number | null;
  lng?: number | null;
  defaultLat?: number | null;
  defaultLng?: number | null;
  placeholder?: string;
  inputClassName?: string;
  required?: boolean;
  onSelectAddress?: (item: {
    address: string;
    city: string | null;
    metro: string | null;
    lat: number | null;
    lng: number | null;
  }) => void;
}

export function AddressAutocomplete({
  name = "homeAddress",
  latName = "homeLat",
  lngName = "homeLng",
  cityName,
  city,
  defaultCity = "",
  value,
  defaultValue = "",
  lat,
  lng,
  defaultLat = null,
  defaultLng = null,
  placeholder = "Улица, дом или район проживания (например: пр-кт Мира, д. 112)",
  inputClassName = "input !text-sm",
  required = false,
  onSelectAddress,
}: Props) {
  const isControlled = value !== undefined;
  const [innerText, setInnerText] = useState(defaultValue);
  const [innerLat, setInnerLat] = useState<number | null>(defaultLat);
  const [innerLng, setInnerLng] = useState<number | null>(defaultLng);
  const [innerCity, setInnerCity] = useState(defaultCity);

  const text = isControlled ? value : innerText;
  const resolvedLat = lat !== undefined ? lat : innerLat;
  const resolvedLng = lng !== undefined ? lng : innerLng;

  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    const q = text.trim();
    if (q.length < 3 || !open) {
      if (q.length < 3) setSuggestions([]);
      setActiveIdx(-1);
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const sp = new URLSearchParams({ q });
        if (city?.trim()) sp.set("city", city.trim());
        const res = await fetch(`/api/suggest/address?${sp.toString()}`, {
          signal: ctrl.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { addresses?: SuggestionItem[] };
          setSuggestions(data.addresses ?? []);
          setActiveIdx(-1);
        }
      } catch {
        // ignore abort/network
      } finally {
        setLoading(false);
      }
    }, 260);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [text, city, open]);

  const handleChange = (nextVal: string) => {
    if (!isControlled) {
      setInnerText(nextVal);
      setInnerLat(null);
      setInnerLng(null);
      setInnerCity("");
    }
    onSelectAddress?.({
      address: nextVal,
      city: null,
      metro: null,
      lat: null,
      lng: null,
    });
    setOpen(true);
  };

  const handlePick = (item: SuggestionItem) => {
    skipNextFetchRef.current = true;
    if (!isControlled) {
      setInnerText(item.value);
      setInnerLat(item.lat);
      setInnerLng(item.lng);
      setInnerCity(item.city ?? "");
    }
    onSelectAddress?.({
      address: item.value,
      city: item.city,
      metro: item.metro,
      lat: item.lat,
      lng: item.lng,
    });
    setOpen(false);
  };

  const hasCoords = resolvedLat !== null && resolvedLng !== null;

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <MapPin className="w-3.5 h-3.5 text-black/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          name={name}
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => {
            if (text.trim().length >= 3) setOpen(true);
          }}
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
              const picked = suggestions[activeIdx >= 0 ? activeIdx : 0];
              if (picked) handlePick(picked);
            }
          }}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          className={`${inputClassName} !pl-8 !pr-8`}
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 text-[#5250F7] animate-spin" />
          ) : hasCoords ? (
            <span title="Координаты определены для подбора ближайших смен">
              <Check className="w-3.5 h-3.5 text-[#4D7C0F]" />
            </span>
          ) : null}
        </span>
      </div>

      {latName ? <input type="hidden" name={latName} value={resolvedLat ?? ""} /> : null}
      {lngName ? <input type="hidden" name={lngName} value={resolvedLng ?? ""} /> : null}
      {cityName && <input type="hidden" name={cityName} value={innerCity} />}

      {open && suggestions.length > 0 && (
        <ul className="absolute z-40 left-0 right-0 mt-1.5 rounded-2xl bg-white border border-black/[0.08] shadow-[0_12px_32px_rgba(0,0,0,0.12)] py-1 max-h-56 overflow-y-auto">
          {suggestions.map((item, idx) => (
            <li key={`${item.value}-${idx}`}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handlePick(item);
                }}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`w-full text-left px-3.5 py-2 text-xs transition-colors flex items-start justify-between gap-2 ${
                  idx === activeIdx ? "bg-[#EEF2FF]" : "hover:bg-[#F4F4F5]"
                }`}
              >
                <span className="text-[#111111] leading-snug">{item.value}</span>
                {item.metro && (
                  <span className="text-[10px] text-[#5250F7] shrink-0 font-medium">
                    м. {item.metro}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
