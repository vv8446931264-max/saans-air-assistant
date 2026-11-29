/** Live air quality + weather from Open-Meteo (Copernicus CAMS). Free, keyless, cached per ~1 km cell. */
import { z } from "zod";
import {
  categorize,
  cigarettesPerDay,
  findWindow,
  isDaytimeWindow,
  isSmogTrap,
  round1,
  type HourPoint,
} from "./aqi.ts";
import { createCache } from "./cache.ts";

const UPSTREAM_TIMEOUT_MS = 8_000;
const HOURS = 24;
const WINDOW_HOURS = 2;

const AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";

const num = z.number();
const airResponse = z.object({
  timezone: z.string(),
  current: z.object({
    time: z.string(),
    us_aqi: num,
    pm2_5: num,
    pm10: num,
    nitrogen_dioxide: num,
    ozone: num,
    carbon_monoxide: num,
  }),
  hourly: z.object({ time: z.array(z.string()), pm2_5: z.array(num.nullable()), us_aqi: z.array(num.nullable()) }),
});
const weatherResponse = z.object({
  current: z.object({ temperature_2m: num, wind_speed_10m: num, relative_humidity_2m: num }),
  hourly: z.object({ boundary_layer_height: z.array(num.nullable()) }),
});
const geocodeResponse = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        admin1: z.string().optional(),
        country: z.string().optional(),
        latitude: num,
        longitude: num,
      }),
    )
    .optional(),
});

export class UpstreamError extends Error {}

async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!res.ok) throw new UpstreamError(`Upstream ${new URL(url).host} responded ${res.status}`);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new UpstreamError(`Unexpected response from ${new URL(url).host}`);
  return parsed.data;
}

/**
 * Fetches current air quality, a 24-hour PM2.5 forecast and the weather that drives smog, in parallel,
 * then derives the category, smog-trap flag, cigarette equivalence and clean/dirty windows.
 * @throws {UpstreamError} When Open-Meteo is unreachable or returns an unexpected shape.
 */
export async function fetchAir(lat: number, lon: number) {
  const coords = `latitude=${lat}&longitude=${lon}&timezone=auto`;
  const [air, weather] = await Promise.all([
    getJson(
      `${AIR_URL}?${coords}&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide&hourly=pm2_5,us_aqi&forecast_hours=${HOURS}`,
      airResponse,
    ),
    getJson(
      `${WEATHER_URL}?${coords}&current=temperature_2m,wind_speed_10m,relative_humidity_2m&hourly=boundary_layer_height&forecast_hours=1`,
      weatherResponse,
    ),
  ]);

  const { current } = air;
  const hourly: HourPoint[] = air.hourly.time.flatMap((time, i) => {
    const pm25 = air.hourly.pm2_5[i];
    const usAqi = air.hourly.us_aqi[i];
    return pm25 == null || usAqi == null ? [] : [{ time, pm25: round1(pm25), usAqi: Math.round(usAqi) }];
  });
  const windKmh = weather.current.wind_speed_10m;
  const boundaryLayerM = weather.hourly.boundary_layer_height[0] ?? null;

  return {
    location: { lat, lon, timezone: air.timezone },
    current: {
      time: current.time,
      usAqi: Math.round(current.us_aqi),
      pm25: round1(current.pm2_5),
      pm10: round1(current.pm10),
      no2: round1(current.nitrogen_dioxide),
      o3: round1(current.ozone),
      co: Math.round(current.carbon_monoxide),
    },
    category: categorize(current.us_aqi),
    weather: {
      temperatureC: round1(weather.current.temperature_2m),
      windKmh: round1(windKmh),
      humidity: Math.round(weather.current.relative_humidity_2m),
      boundaryLayerM: boundaryLayerM === null ? null : Math.round(boundaryLayerM),
    },
    smogTrap: boundaryLayerM !== null && isSmogTrap(windKmh, boundaryLayerM),
    cigarettesPerDay: cigarettesPerDay(current.pm2_5),
    hourly,
    windows: {
      outdoor: findWindow(hourly, WINDOW_HOURS, "min", isDaytimeWindow),
      worst: findWindow(hourly, WINDOW_HOURS, "max"),
    },
  };
}

export type AirReport = Awaited<ReturnType<typeof fetchAir>>;

/** ~1.1 km grid: nearby users share a cache entry and exact coordinates are never sent upstream. */
export const snap = (n: number): number => Math.round(n * 100) / 100;

const airCache = createCache<AirReport>(10 * 60_000);
const geoCache = createCache<GeoResult[]>(24 * 60 * 60_000);

/** Cached {@link fetchAir} for the ~1 km cell around a point (10-minute TTL, in-flight requests shared). */
export function getAir(lat: number, lon: number): Promise<AirReport> {
  const [la, lo] = [snap(lat), snap(lon)];
  return airCache.get(`${la},${lo}`, () => fetchAir(la, lo));
}

export interface GeoResult {
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lon: number;
}

/** Up to five places matching `query`, cached for 24 hours. Coordinates are snapped to ~1 km. */
export function geocode(query: string): Promise<GeoResult[]> {
  const q = query.toLowerCase();
  return geoCache.get(q, async () => {
    const data = await getJson(
      `${GEOCODE_URL}?name=${encodeURIComponent(q)}&count=5&language=en&format=json`,
      geocodeResponse,
    );
    return (data.results ?? []).map(({ name, admin1, country, latitude, longitude }) => ({
      name,
      admin1,
      country,
      lat: snap(latitude),
      lon: snap(longitude),
    }));
  });
}
