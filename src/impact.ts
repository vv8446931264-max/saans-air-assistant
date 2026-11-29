/** Deterministic "direct impact" maths. The AI model explains these numbers; it never invents them. */
import { round1 } from "./aqi.ts";

export const COMMUTE_MODES = ["car", "two_wheeler", "auto", "bus", "metro", "bicycle", "walk", "wfh"] as const;
export type CommuteMode = (typeof COMMUTE_MODES)[number];

/**
 * Indicative kg CO2e per passenger-km for Indian cities: fuel economy × fuel carbon content,
 * occupancy-adjusted for shared modes; electric modes use a ~0.7 kg/kWh grid.
 */
export const KG_CO2_PER_PKM: Record<CommuteMode, number> = {
  car: 0.15,
  two_wheeler: 0.05,
  auto: 0.07,
  bus: 0.04,
  metro: 0.03,
  bicycle: 0,
  walk: 0,
  wfh: 0,
};

/** Realistic swaps only: nobody walks 12 km to work. */
const MAX_KM: Partial<Record<CommuteMode, number>> = { walk: 3, bicycle: 10 };
const SWAP_CANDIDATES: readonly CommuteMode[] = ["walk", "bicycle", "metro", "bus", "two_wheeler"];
const WEEKS_PER_YEAR = 48;

export interface CommuteSwap {
  mode: CommuteMode;
  weeklyKgCo2Saved: number;
  yearlyKgCo2Saved: number;
}

/**
 * Weekly commute emissions and up to three realistic lower-carbon swaps, largest saving first.
 * @param km One-way distance; the round trip is counted.
 * @example commuteImpact("car", 12, 5).swaps[0] // → { mode: "metro", weeklyKgCo2Saved: 14.4, yearlyKgCo2Saved: 691 }
 */
export function commuteImpact(mode: CommuteMode, km: number, daysPerWeek: number) {
  const weeklyKm = km * 2 * daysPerWeek; // round trip
  const current = KG_CO2_PER_PKM[mode] * weeklyKm;
  const swaps: CommuteSwap[] = SWAP_CANDIDATES.filter(
    (alt) => alt !== mode && KG_CO2_PER_PKM[alt] < KG_CO2_PER_PKM[mode] && km <= (MAX_KM[alt] ?? Infinity),
  )
    .map((alt) => {
      const weekly = (KG_CO2_PER_PKM[mode] - KG_CO2_PER_PKM[alt]) * weeklyKm;
      return { mode: alt, weeklyKgCo2Saved: round1(weekly), yearlyKgCo2Saved: Math.round(weekly * WEEKS_PER_YEAR) };
    })
    .filter((swap) => swap.weeklyKgCo2Saved > 0)
    .sort((a, b) => b.weeklyKgCo2Saved - a.weeklyKgCo2Saved)
    .slice(0, 3);
  return { currentWeeklyKgCo2: round1(current), swaps };
}

/** Single-zone steady-state mass balance (Nazaroff 2004): C_in = P·a·C_out / (a + k + CADR/V). */
export const INDOOR = {
  ceilingM: 2.75,
  depositionPerH: 0.2, // k: particles settling on surfaces
  closed: { achPerH: 0.5, penetration: 0.8 }, // windows shut, typical Indian flat
  open: { achPerH: 3, penetration: 1 }, // windows open
  typicalCadr: 250, // m³/h, a common mid-range HEPA purifier
} as const;

/** How a room exchanges air with outdoors, such as `INDOOR.closed` or `INDOOR.open`. */
export interface Ventilation {
  /** Air changes per hour with outdoors. */
  readonly achPerH: number;
  /** Fraction of outdoor particles that get in (0–1). */
  readonly penetration: number;
}

/** One room, as {@link indoorPm25} models it. */
export interface IndoorInputs {
  /** Outdoor PM2.5, µg/m³. */
  outdoor: number;
  /** Room volume, m³. */
  roomM3: number;
  /** Purifier clean-air delivery rate, m³/h (0 for none). */
  cadr: number;
  ventilation: Ventilation;
}

/**
 * Steady-state indoor PM2.5 (µg/m³) for one room.
 * @example indoorPm25({ outdoor: 100, roomM3: 55, cadr: 0, ventilation: INDOOR.closed }) // → 57.1
 */
export function indoorPm25({ outdoor, roomM3, cadr, ventilation }: IndoorInputs): number {
  const { achPerH, penetration } = ventilation;
  return round1((penetration * achPerH * outdoor) / (achPerH + INDOOR.depositionPerH + cadr / roomM3));
}

/** Indoor PM2.5 for a closed room, the same room with a purifier (typical 250 m³/h if none), and windows open. */
export function indoorScenarios(outdoorPm25: number, roomM2: number, purifierCadr: number) {
  const roomM3 = Math.round(roomM2 * INDOOR.ceilingM);
  const cadr = purifierCadr > 0 ? purifierCadr : INDOOR.typicalCadr;
  const room = { outdoor: outdoorPm25, roomM3 };
  return {
    outdoorPm25: round1(outdoorPm25),
    closedNoPurifier: indoorPm25({ ...room, cadr: 0, ventilation: INDOOR.closed }),
    withPurifier: indoorPm25({ ...room, cadr, ventilation: INDOOR.closed }),
    windowsOpen: indoorPm25({ ...room, cadr: 0, ventilation: INDOOR.open }),
    purifierCadr: cadr,
    roomM3,
  };
}

export type IndoorScenarios = ReturnType<typeof indoorScenarios>;
