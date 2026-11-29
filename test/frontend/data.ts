/** Deterministic Air and PlanResponse fixtures shaped like the /api responses. */
import type { Air, PlanResponse } from "../../public/js/types.js";

export function air(overrides: Partial<Air> = {}): Air {
  const hourly = Array.from({ length: 24 }, (_, h) => ({
    time: `2026-01-15T${String(h).padStart(2, "0")}:00`,
    pm25: 30 + h * 5,
    usAqi: 90 + h * 6,
  }));
  return {
    location: { lat: 28.61, lon: 77.21, timezone: "Asia/Kolkata" },
    current: { time: "2026-01-15T07:00", usAqi: 252, pm25: 140 },
    category: { level: 4, label: "Very Unhealthy", color: "#8f3f97", advice: "Avoid outdoor exertion." },
    weather: { temperatureC: 9.5, windKmh: 3.2, humidity: 78, boundaryLayerM: 140 },
    smogTrap: true,
    cigarettesPerDay: 6.4,
    hourly,
    windows: {
      outdoor: { start: "2026-01-15T12:00", end: "2026-01-15T14:00", avgPm25: 31 },
      worst: { start: "2026-01-16T18:00", end: "2026-01-16T20:00", avgPm25: 165 },
    },
    ...overrides,
  };
}

export function planResponse(source: PlanResponse["source"] = "bedrock", alerts: string[] = []): PlanResponse {
  return {
    source,
    air: air(),
    metrics: {
      indoor: { outdoorPm25: 140, closedNoPurifier: 70, windowsOpen: 120, withPurifier: 20, purifierCadr: 200 },
      commute: [{ mode: "metro", weeklyKgCo2Saved: 14.4, yearlyKgCo2Saved: 748.8 }],
      currentCommuteWeeklyKgCo2: 20,
    },
    plan: {
      headline: "Keep windows shut",
      summary: "PM2.5 is high today.",
      routine: [{ time: "07:00", action: "Stay indoors", why: "PM2.5 is high" }],
      indoorHacks: [{ title: "Run the purifier", how: "Close the door", impact: "Cuts PM2.5" }],
      alternatives: [{ swap: "Take the metro", impact: "Saves 14.4 kg CO2" }],
      alerts,
    },
  };
}
