import { describe, it, expect } from "vitest";
import { haversineDistanceKm, formatDistanceKm, searchOfflineAddresses } from "@/lib/domain/geo";
import { scoreCandidateForShift } from "@/lib/domain/geo-matching";
import { deriveCityFromInn } from "@/lib/domain/jump-finance";

describe("Geo distance and address matching", () => {
  it("calculates realistic distance in km between VDNKh and Alekseevskaya", () => {
    const km = haversineDistanceKm(55.8226, 37.6467, 55.8078, 37.6386);
    expect(km).toBeGreaterThan(1.4);
    expect(km).toBeLessThan(2.0);
    expect(formatDistanceKm(km)).toContain("км");
    expect(formatDistanceKm(0.45)).toBe("450 м");
  });

  it("finds offline Moscow landmark addresses", () => {
    const items = searchOfflineAddresses("Мира", "Москва");
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].lat).not.toBeNull();
    expect(items[0].lng).not.toBeNull();
  });

  it("ranks closer and skill-matched workers higher for a shift", () => {
    const shift = {
      id: "s1",
      positionId: 1,
      positionName: "Официант",
      city: "Москва",
      cityKey: "москва",
      metro: "ВДНХ",
      address: "г Москва, пр-кт Мира, д 150",
      lat: 55.8226,
      lng: 37.6467,
      orgId: "org1",
      shiftStart: new Date(),
      shiftEnd: new Date(Date.now() + 3600_000 * 8),
    };

    const near = scoreCandidateForShift(shift, {
      city: "Москва",
      cityKey: "москва",
      homeAddress: "г Москва, ул Ярославская, д 10",
      homeLat: 55.8172,
      homeLng: 37.6494,
      metro: "ВДНХ",
      positionIds: [1],
      hasMedBook: true,
      npdStatus: "ACTIVE",
      hasJump: true,
      sbStatus: "APPROVED",
      isTop: true,
      avgRating: 4.9,
      noShows: 0,
    });

    const far = scoreCandidateForShift(shift, {
      city: "Москва",
      cityKey: "москва",
      homeAddress: "г Москва, пр-кт Вернадского, д 39",
      homeLat: 55.6761,
      homeLng: 37.5061,
      metro: "Проспект Вернадского",
      positionIds: [2],
      hasMedBook: false,
      npdStatus: null,
      hasJump: false,
      sbStatus: "NONE",
      isTop: false,
      avgRating: 3.8,
      noShows: 1,
    });

    expect(near.distanceKm).not.toBeNull();
    expect(far.distanceKm).not.toBeNull();
    expect(near.distanceKm!).toBeLessThan(far.distanceKm!);
    expect(near.score).toBeGreaterThan(far.score);
  });

  it("derives region city hint from Russian INN prefix", () => {
    expect(deriveCityFromInn("771234567890")).toBe("Москва");
    expect(deriveCityFromInn("781234567890")).toBe("Санкт-Петербург");
    expect(deriveCityFromInn("161234567890")).toBe("Казань");
  });
});
