const PERKS: { key: "paysTravel" | "providesMeal" | "providesLodging"; label: string }[] = [
  { key: "paysTravel", label: "Проезд оплачивается" },
  { key: "providesMeal", label: "Питание" },
  { key: "providesLodging", label: "Проживание" },
];

/** Что входит сверх оплаты — для соискателя это часть цены смены. */
export function ShiftPerksBadges({
  shift,
}: {
  shift: { paysTravel: boolean; providesMeal: boolean; providesLodging: boolean };
}) {
  const active = PERKS.filter((p) => shift[p.key]);
  if (active.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2 mb-6">
      {active.map((p) => (
        <span key={p.key} className="badge-success">{p.label}</span>
      ))}
    </div>
  );
}
