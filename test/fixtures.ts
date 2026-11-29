/** Shared, hand-built fixtures: no network, no clock, fully deterministic. */
import type { AirReport } from "../src/air.ts";
import { categorize } from "../src/aqi.ts";
import type { AiPlan, Profile } from "../src/schemas.ts";

export function profile(
  overrides: {
    household?: Partial<Profile["household"]>;
    commute?: Partial<Profile["commute"]>;
    home?: Partial<Profile["home"]>;
    activities?: Profile["activities"];
  } = {},
): Profile {
  return {
    household: { children: false, elderly: false, respiratory: false, pregnant: false, ...overrides.household },
    commute: { mode: "car", km: 12, daysPerWeek: 5, ...overrides.commute },
    home: { roomM2: 20, purifierCadr: 0, cooking: "lpg", heating: "none", ...overrides.home },
    activities: overrides.activities ?? ["morning_walk"],
  };
}

const PM25 = [
  90, 95, 100, 110, 120, 130, 140, 120, 80, 60, 40, 35, 30, 32, 45, 70, 100, 140, 160, 170, 150, 130, 110, 100,
];

/** A smoggy winter day in Delhi-like conditions. Cleanest daytime pair: 12:00-14:00; worst pair: 18:00-20:00. */
export function airReport(overrides: Partial<AirReport> = {}): AirReport {
  const hourly = PM25.map((pm25, h) => ({
    time: `2026-01-15T${String(h).padStart(2, "0")}:00`,
    pm25,
    usAqi: Math.round(pm25 * 1.8),
  }));
  return {
    location: { lat: 28.61, lon: 77.21, timezone: "Asia/Kolkata" },
    current: { time: "2026-01-15T07:00", usAqi: 252, pm25: 140, pm10: 210, no2: 55, o3: 12, co: 900 },
    category: categorize(252),
    weather: { temperatureC: 9.5, windKmh: 3.2, humidity: 78, boundaryLayerM: 140 },
    smogTrap: true,
    cigarettesPerDay: 6.4,
    hourly,
    windows: {
      outdoor: { start: "2026-01-15T12:00", end: "2026-01-15T14:00", avgPm25: 31 },
      worst: { start: "2026-01-15T18:00", end: "2026-01-15T20:00", avgPm25: 165 },
    },
    ...overrides,
  };
}

export function aiPlan(): AiPlan {
  return {
    headline: "Very unhealthy air: keep windows shut and go out only at midday",
    summary: "PM2.5 is 140 ug/m3 and a smog trap is holding smoke near the ground.",
    routine: [{ time: "07:00", action: "Stay indoors", why: "PM2.5 is high" }],
    indoorHacks: [
      { title: "Run the purifier", how: "Close the door and run it on high", impact: "Cuts indoor PM2.5 sharply" },
    ],
    alternatives: [{ swap: "Take the metro", impact: "Saves 14.4 kg CO2 a week" }],
    alerts: [],
  };
}
