"use client";

import { useState } from "react";
import { MetroPicker } from "./MetroPicker";
import { CitySelect } from "./CitySelect";

/**
 * Город и станции метро одним блоком: станции зависят от выбранного города,
 * поэтому город живёт в состоянии, а не просто в поле. Подсказка города —
 * DaData через нашу ручку; ввести город руками тоже можно, в стране больше
 * тысячи населённых пунктов и справочник всегда чуть отстаёт.
 */
export function LocationFields({
  defaultCity,
  defaultMetro,
  metroCities,
  metroLabel = "Укажите станции метро, удобные для работы",
  metroHint,
  cityOnly = false,
}: {
  defaultCity: string;
  defaultMetro: string;
  metroCities: string[];
  metroLabel?: string;
  metroHint?: string;
  /** Профилю заказчика станции не нужны — там только город. */
  cityOnly?: boolean;
}) {
  const [city, setCity] = useState(defaultCity);

  const cityChanged = city.trim().toLowerCase() !== defaultCity.trim().toLowerCase();
  const hasMetro = metroCities.some(
    (c) => c.toLowerCase() === city.trim().toLowerCase(),
  );

  return (
    <>
      <CitySelect defaultValue={defaultCity} onCityChange={setCity} />

      {cityOnly ? null : hasMetro ? (
        <div>
          <label className="label">{metroLabel}</label>
          <MetroPicker
            key={city.trim().toLowerCase()}
            name="metro"
            defaultValue={cityChanged ? "" : defaultMetro}
            city={city}
            hint={metroHint}
          />
        </div>
      ) : (
        // При смене на город без метро (например, Сочи) очищаем станции прежнего города (M-4)
        <input type="hidden" name="metro" value={cityChanged ? "" : defaultMetro} />
      )}
    </>
  );
}
