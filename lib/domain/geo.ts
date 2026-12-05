import { suggestAddress, type AddressSuggestion } from "@/lib/dadata";

/**
 * Расстояние между двумя точками на Земле по формуле гаверсинусов (в км).
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function formatDistanceKm(km: number): string {
  if (km < 1) {
    return `${Math.max(100, Math.round(km * 1000))} м`;
  }
  if (km < 10) {
    return `${km.toFixed(1).replace(".", ",")} км`;
  }
  return `${Math.round(km)} км`;
}

/**
 * Офлайн-справочник ориентиров и районов ключевых HoReCa-городов РФ:
 * срабатывает мгновенно, если нет ключа DaData и Nominatim недоступен.
 */
const OFFLINE_LANDMARKS: Array<{
  tokens: string[];
  value: string;
  city: string;
  metro: string | null;
  lat: number;
  lng: number;
}> = [
  { tokens: ["мира", "вднх", "космос", "алексеев"], value: "г Москва, пр-кт Мира, д 150", city: "Москва", metro: "ВДНХ", lat: 55.8226, lng: 37.6467 },
  { tokens: ["алексеев", "мира"], value: "г Москва, пр-кт Мира, д 112", city: "Москва", metro: "Алексеевская", lat: 55.8078, lng: 37.6386 },
  { tokens: ["ярослав", "вднх", "ростокин"], value: "г Москва, ул Ярославская, д 10", city: "Москва", metro: "ВДНХ", lat: 55.8172, lng: 37.6494 },
  { tokens: ["касаткин", "вднх"], value: "г Москва, ул Касаткина, д 11", city: "Москва", metro: "ВДНХ", lat: 55.8256, lng: 37.6562 },
  { tokens: ["бабушкин", "енисей"], value: "г Москва, ул Енисейская, д 19", city: "Москва", metro: "Бабушкинская", lat: 55.8698, lng: 37.6641 },
  { tokens: ["останкин", "королев", "академика"], value: "г Москва, ул Академика Королёва, д 12", city: "Москва", metro: "ВДНХ", lat: 55.8219, lng: 37.6194 },
  { tokens: ["сокольн", "руссак"], value: "г Москва, ул Русаковская, д 24", city: "Москва", metro: "Сокольники", lat: 55.7892, lng: 37.6798 },
  { tokens: ["тверск", "пушкин", "центр"], value: "г Москва, ул Тверская, д 18", city: "Москва", metro: "Тверская", lat: 55.7654, lng: 37.6052 },
  { tokens: ["арбат", "смолен"], value: "г Москва, ул Новый Арбат, д 15", city: "Москва", metro: "Арбатская", lat: 55.7521, lng: 37.5937 },
  { tokens: ["проспект вернад", "юго-запад"], value: "г Москва, пр-кт Вернадского, д 39", city: "Москва", metro: "Проспект Вернадского", lat: 55.6761, lng: 37.5061 },
  { tokens: ["ленинград", "динамо", "белорус"], value: "г Москва, Ленинградский пр-кт, д 37", city: "Москва", metro: "Динамо", lat: 55.7924, lng: 37.5517 },
  { tokens: ["марксист", "таган"], value: "г Москва, ул Марксистская, д 20", city: "Москва", metro: "Таганская", lat: 55.7393, lng: 37.6584 },
  { tokens: ["невск", "питер", "санкт"], value: "г Санкт-Петербург, Невский пр-кт, д 55", city: "Санкт-Петербург", metro: "Маяковская", lat: 59.9325, lng: 30.3551 },
  { tokens: ["московский", "санкт"], value: "г Санкт-Петербург, Московский пр-кт, д 97", city: "Санкт-Петербург", metro: "Московские ворота", lat: 59.8919, lng: 30.3186 },
  { tokens: ["курорт", "сочи", "адлер"], value: "г Сочи, Курортный пр-кт, д 75", city: "Сочи", metro: null, lat: 43.5689, lng: 39.7405 },
  { tokens: ["бауман", "казан"], value: "г Казань, ул Баумана, д 44", city: "Казань", metro: "Площадь Тукая", lat: 55.7902, lng: 49.1144 },
];

export function searchOfflineAddresses(
  query: string,
  city?: string,
  limit = 6,
): AddressSuggestion[] {
  const q = query.trim().toLowerCase();
  const cityLow = (city ?? "").trim().toLowerCase();
  const list = OFFLINE_LANDMARKS.filter((item) => {
    if (cityLow && !item.city.toLowerCase().includes(cityLow)) return false;
    if (!q) return true;
    return (
      item.value.toLowerCase().includes(q) ||
      item.tokens.some((t) => q.includes(t) || t.includes(q)) ||
      (item.metro && item.metro.toLowerCase().includes(q))
    );
  });
  return list.slice(0, limit).map((item) => ({
    value: item.value,
    city: item.city,
    metro: item.metro,
    lat: item.lat,
    lng: item.lng,
  }));
}

/**
 * Подсказка адреса проживания:
 * 1) DaData (если задан DADATA_API_KEY) — максимальная точность по РФ + метро + координаты
 * 2) OpenStreetMap Nominatim (бесплатный геокодер, работает без ключа)
 * 3) Офлайн-справочник ключевых районов/улиц (если сеть недоступна)
 */
export async function suggestRussianAddresses(
  query: string,
  city?: string,
  count = 6,
): Promise<{ addresses: AddressSuggestion[]; source: "dadata" | "nominatim" | "offline" }> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return { addresses: searchOfflineAddresses(trimmed, city, count), source: "offline" };
  }

  // 1. DaData
  const fromDadata = await suggestAddress(trimmed, city, count);
  if (fromDadata && fromDadata.length > 0) {
    return { addresses: fromDadata, source: "dadata" };
  }

  // 2. Nominatim (OSM)
  try {
    const searchQuery =
      city && !trimmed.toLowerCase().includes(city.toLowerCase())
        ? `${city}, ${trimmed}`
        : trimmed;
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", searchQuery);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("countrycodes", "ru");
    url.searchParams.set("accept-language", "ru");
    url.searchParams.set("limit", String(count));

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": "HorecaTech-VMS/1.0 (noreply@horecago.tech)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(3500),
    });

    if (res.ok) {
      const items = (await res.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        address?: {
          city?: string;
          town?: string;
          village?: string;
          state?: string;
          road?: string;
          house_number?: string;
          suburb?: string;
        };
      }>;
      const mapped: AddressSuggestion[] = [];
      for (const item of items) {
        const addr = item.address ?? {};
        const resolvedCity = addr.city || addr.town || addr.village || addr.state || city || null;
        const shortParts = [
          resolvedCity,
          addr.road,
          addr.house_number ? `д. ${addr.house_number}` : null,
        ].filter(Boolean);
        const value =
          shortParts.length >= 2
            ? shortParts.join(", ")
            : (item.display_name ?? "").split(",").slice(0, 3).join(",").trim();
        if (!value) continue;
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        mapped.push({
          value,
          city: resolvedCity,
          metro: null,
          lat: Number.isFinite(lat) ? lat : null,
          lng: Number.isFinite(lng) ? lng : null,
        });
      }
      if (mapped.length > 0) {
        return { addresses: mapped, source: "nominatim" };
      }
    }
  } catch {
    // Молча переходим на офлайн-справочник
  }

  // 3. Офлайн-справочник
  return {
    addresses: searchOfflineAddresses(trimmed, city, count),
    source: "offline",
  };
}

/**
 * Геокодирование одного адреса в координаты { lat, lng } при сохранении формы.
 */
export async function geocodeAddress(
  address: string | null | undefined,
  city?: string | null,
): Promise<{ lat: number; lng: number; city?: string | null; metro?: string | null } | null> {
  const trimmed = (address ?? "").trim();
  if (trimmed.length < 3) return null;

  const { addresses } = await suggestRussianAddresses(trimmed, city ?? undefined, 1);
  const first = addresses[0];
  if (first && first.lat !== null && first.lng !== null) {
    return {
      lat: first.lat,
      lng: first.lng,
      city: first.city,
      metro: first.metro,
    };
  }
  return null;
}
