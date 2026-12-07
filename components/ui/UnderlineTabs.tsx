"use client";

export interface TabOption<K extends string> {
  key: K;
  label: string;
  count?: number;
}

export function UnderlineTabs<K extends string>({
  items,
  activeKey,
  onChange,
}: {
  items: readonly TabOption<K>[];
  activeKey: K;
  onChange: (key: K) => void;
}) {
  return (
    <div className="flex items-center gap-6 overflow-x-auto">
      {items.map((item) => {
        const active = activeKey === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onChange(item.key)}
            className={`inline-flex items-center gap-1.5 pb-3 text-sm transition-colors whitespace-nowrap -mb-px border-b-2 ${
              active
                ? "border-[#111111] text-[#111111] font-medium"
                : "border-transparent text-black/45 hover:text-[#111111] font-normal"
            }`}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={`text-xs tabular-nums ${active ? "text-black/50" : "text-black/35"}`}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
