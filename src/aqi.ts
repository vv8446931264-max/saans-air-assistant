/** Pure air-quality maths: AQI bands, smog-trap detection, cigarette equivalence, clean/dirty windows. */

export interface HourPoint {
  time: string; // local ISO "YYYY-MM-DDTHH:MM" (no offset, as returned by Open-Meteo with timezone=auto)
  pm25: number;
  usAqi: number;
}

export interface TimeWindow {
  start: string;
  end: string;
  avgPm25: number;
}

export interface Category {
  level: number;
  label: string;
  color: string;
  advice: string;
}

type Band = Omit<Category, "level"> & { max: number };

/** The open-ended top band: everything above 300, and the cautious answer for a reading no band matches. */
const HAZARDOUS: Band = {
  max: Infinity,
  label: "Hazardous",
  color: "#7e0023",
  advice: "Health emergency: stay indoors with filtered air and wear an N95 if you must go out.",
};

/** US EPA AQI bands. Upper bound inclusive; the last band is open-ended so every value matches. */
export const AQI_BANDS: readonly Band[] = [
  {
    max: 50,
    label: "Good",
    color: "#00e400",
    advice: "Air is clean — a good time to air out your home and exercise outdoors.",
  },
  {
    max: 100,
    label: "Moderate",
    color: "#ffff00",
    advice: "Unusually sensitive people should limit long or intense outdoor exertion.",
  },
  {
    max: 150,
    label: "Unhealthy for Sensitive Groups",
    color: "#ff7e00",
    advice: "Children, older adults and people with asthma or heart disease should cut outdoor exertion.",
  },
  {
    max: 200,
    label: "Unhealthy",
    color: "#ff0000",
    advice: "Everyone should reduce prolonged outdoor exertion; sensitive groups should stay indoors.",
  },
  {
    max: 300,
    label: "Very Unhealthy",
    color: "#8f3f97",
    advice: "Avoid outdoor exertion, keep windows shut and run air purifiers.",
  },
  HAZARDOUS,
];

/**
 * Maps a US AQI value to its EPA band. NaN, the only value no band matches, falls back to Hazardous.
 * @example categorize(226).label // → "Very Unhealthy"
 */
export function categorize(usAqi: number): Category {
  const band = AQI_BANDS.find(({ max }) => usAqi <= max) ?? HAZARDOUS;
  const { label, color, advice } = band;
  return { level: AQI_BANDS.indexOf(band), label, color, advice };
}

/** 22 µg/m³ of PM2.5 breathed for 24 h ≈ smoking one cigarette (Berkeley Earth, 2015). */
export const PM25_PER_CIGARETTE = 22;

/** Rounds to one decimal place, the precision every displayed figure uses. */
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Daily PM2.5 exposure expressed as cigarettes smoked (1 decimal). Negative inputs clamp to 0. */
export const cigarettesPerDay = (pm25: number): number => round1(Math.max(0, pm25) / PM25_PER_CIGARETTE);

/** Winter smog trap: almost no wind plus a shallow mixing layer means emissions pile up near the ground. */
export const SMOG_TRAP = { maxWindKmh: 7, maxBoundaryLayerM: 300 } as const;

/** True when wind is below 7 km/h and the boundary layer is below 300 m (both strict). */
export const isSmogTrap = (windKmh: number, boundaryLayerM: number): boolean =>
  windKmh < SMOG_TRAP.maxWindKmh && boundaryLayerM < SMOG_TRAP.maxBoundaryLayerM;

/** Add one hour to a local ISO minute string without involving time zones. */
export const addHour = (time: string): string =>
  new Date(Date.parse(`${time}:00Z`) + 3_600_000).toISOString().slice(0, 16);

const hourOf = (time: string): number => Number(time.slice(11, 13));

/** Outdoor plans only make sense while people are awake: windows must sit inside 06:00–21:00. */
export const isDaytimeWindow = (start: string, hours: number): boolean =>
  hourOf(start) >= 6 && hourOf(start) + hours <= 21;

/**
 * Best (`min`) or worst (`max`) average PM2.5 over `size` consecutive hours.
 * Single pass with a running sum: O(n) regardless of window size.
 */
export function findWindow(
  hours: readonly HourPoint[],
  size: number,
  mode: "min" | "max",
  allow: (start: string, size: number) => boolean = () => true,
): TimeWindow | null {
  let sum = 0;
  let best: TimeWindow | null = null;
  for (const [i, hour] of hours.entries()) {
    sum += hour.pm25;
    const leaving = hours[i - size]; // the hour that just slid out (undefined while the window fills)
    if (leaving) sum -= leaving.pm25;
    const first = hours[i - size + 1]; // the window's first hour (undefined until it holds `size` hours)
    if (!first || !allow(first.time, size)) continue;
    const avg = sum / size;
    if (!best || (mode === "min" ? avg < best.avgPm25 : avg > best.avgPm25)) {
      best = { start: first.time, end: addHour(hour.time), avgPm25: round1(avg) };
    }
  }
  return best;
}
