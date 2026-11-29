/** Household-specific impact numbers, computed in code so the model can explain but never invent them. */
import type { AirReport } from "./air.ts";
import { commuteImpact, indoorScenarios } from "./impact.ts";
import type { Profile } from "./schemas.ts";

/**
 * Indoor PM2.5 scenarios for the main room plus lower-carbon commute swaps for this household.
 * @example computeMetrics(air, profile).indoor.withPurifier // → 7.9 (µg/m³)
 */
export function computeMetrics(air: AirReport, profile: Profile) {
  const { commute, home } = profile;
  const { currentWeeklyKgCo2, swaps } = commuteImpact(commute.mode, commute.km, commute.daysPerWeek);
  return {
    indoor: indoorScenarios(air.current.pm25, home.roomM2, home.purifierCadr),
    commute: swaps,
    currentCommuteWeeklyKgCo2: currentWeeklyKgCo2,
  };
}

export type Metrics = ReturnType<typeof computeMetrics>;
