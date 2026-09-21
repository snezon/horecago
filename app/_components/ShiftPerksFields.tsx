interface Values {
  paysTravel?: boolean;
  providesMeal?: boolean;
  providesLodging?: boolean;
}

const PERKS: { name: keyof Values; label: string }[] = [
  { name: "paysTravel", label: "Оплачиваем проезд" },
  { name: "providesMeal", label: "Кормим на смене" },
  { name: "providesLodging", label: "Предоставляем проживание" },
];

/** Что входит сверх оплаты. Для соискателя это часть цены, а не мелочь. */
export function ShiftPerksFields({
  values = {},
  kind = "HOURLY",
}: {
  values?: Values;
  kind?: string;
}) {
  return (
    <div className="rounded-xl border border-ink-200 p-4 space-y-3">
      <div className="text-sm font-semibold text-ink-900">
        Что оплачивает работодатель
      </div>
      {PERKS.map((perk) => (
        <label key={perk.name} className="flex items-start gap-2.5 text-sm text-ink-700">
          <input
            type="checkbox"
            name={perk.name}
            value="1"
            // У суточной проживание предлагается отмеченным: «сутки с
            // размещением» без размещения — противоречие. Снять можно.
            defaultChecked={
              values[perk.name] ??
              (perk.name === "providesLodging" && kind === "DAILY")
            }
            className="accent-ink-900 mt-0.5"
          />
          <span>{perk.label}</span>
        </label>
      ))}
    </div>
  );
}
