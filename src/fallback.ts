/** Rule-based plan used when no AI provider answers, so the app always responds. English only. */
import type { AirReport } from "./air.ts";
import type { Metrics } from "./metrics.ts";
import type { AiPlan, Profile } from "./schemas.ts";

/** Low-cost actions that help at any pollution level. */
const STANDARD_HACKS: AiPlan["indoorHacks"] = [
  {
    title: "Seal the gaps",
    how: "Close windows and put a damp towel or tape along gaps in doors and window frames.",
    impact: "Cuts how much outdoor smoke leaks in, lowering indoor PM2.5.",
  },
  {
    title: "Wet-clean, don't sweep",
    how: "Mop floors and wipe surfaces with a damp cloth instead of sweeping or dusting.",
    impact: "Stops settled fine dust from being kicked back into the air you breathe.",
  },
  {
    title: "Skip indoor smoke",
    how: "Avoid incense, mosquito coils, candles and deep-frying; use the kitchen exhaust when cooking.",
    impact: "These sources can push indoor PM2.5 above the levels outside.",
  },
];

const MAX_ALTERNATIVES = 5;

const ACTIVITY_LABELS: Record<Profile["activities"][number], string> = {
  morning_walk: "morning walk",
  school_run: "school run",
  outdoor_sports: "outdoor sports",
  evening_market: "market trip",
  cycling: "cycling",
};

/** "2026-11-30T14:00" → "14:00" */
const clock = (isoMinute: string): string => isoMinute.slice(11, 16);

function buildRoutine(air: AirReport, metrics: Metrics, profile: Profile): AiPlan["routine"] {
  const { current, windows } = air;
  const { indoor } = metrics;
  const routine: AiPlan["routine"] = [
    {
      time: "07:00",
      action: "Check the AQI before stepping out; keep windows closed.",
      why: `PM2.5 is ${current.pm25} µg/m³ right now.`,
    },
    {
      time: "21:30",
      action: "Run the purifier in the bedroom with the door closed overnight.",
      why: `A ${indoor.purifierCadr} m³/h purifier brings the room from ~${indoor.closedNoPurifier} to ~${indoor.withPurifier} µg/m³.`,
    },
  ];
  if (windows.outdoor) {
    const time = clock(windows.outdoor.start);
    for (const activity of profile.activities) {
      routine.push({
        time,
        action: `Schedule your ${ACTIVITY_LABELS[activity]} in this window.`,
        why: "Pollution is lowest now, so exertion inhales the fewest particles.",
      });
    }
    routine.push({
      time,
      action: "Do outdoor activities and air the house now.",
      why: `Cleanest stretch of the day (avg ${windows.outdoor.avgPm25} µg/m³).`,
    });
  }
  if (windows.worst) {
    routine.push({
      time: clock(windows.worst.start),
      action: "Stay indoors with windows shut and the purifier on.",
      why: `Dirtiest stretch of the day (avg ${windows.worst.avgPm25} µg/m³).`,
    });
  }
  return routine.sort((a, b) => a.time.localeCompare(b.time));
}

/** Fuel swaps for the household's cooking and heating, when it uses a polluting fuel. */
function buildFuelSwaps({ home }: Profile): AiPlan["alternatives"] {
  const swaps: AiPlan["alternatives"] = [];
  if (home.cooking === "biomass") {
    swaps.push({
      swap: "Cook on LPG, PNG or induction",
      impact: "Wood and dung fires are a top source of indoor PM2.5; clean fuel can cut kitchen exposure sharply.",
    });
  }
  if (home.heating === "coal_wood" || home.heating === "kerosene") {
    swaps.push({
      swap: "Heat with electric or gas instead of coal, wood or kerosene",
      impact: "Burning solid fuel indoors fills the room with fine particles and carbon monoxide.",
    });
  }
  return swaps;
}

function buildAlternatives(metrics: Metrics, profile: Profile): AiPlan["alternatives"] {
  const commuteSwaps = metrics.commute.map((swap) => ({
    swap: `Commute by ${swap.mode.replace("_", "-")}`,
    impact: `Saves ${swap.weeklyKgCo2Saved} kg CO2 a week (${swap.yearlyKgCo2Saved} kg a year) and cuts exhaust on your route.`,
  }));
  const community = {
    swap: "Never burn leaves or rubbish",
    impact: "Open burning is a major winter PM2.5 source in Indian cities; report it to your municipal helpline.",
  };
  return [...buildFuelSwaps(profile), ...commuteSwaps].slice(0, MAX_ALTERNATIVES - 1).concat(community);
}

function buildAlerts(profile: Profile): string[] {
  const vulnerable = Object.entries(profile.household)
    .filter(([, present]) => present)
    .map(([member]) => member);
  if (vulnerable.length === 0) return [];
  return [
    `Extra care for ${vulnerable.join(", ")}: keep reliever medicines handy; seek a doctor for breathlessness, chest pain or persistent cough.`,
  ];
}

/**
 * Deterministic plan from live data and computed metrics. Always satisfies `aiPlanSchema`.
 * @param air Live air report for the household's location.
 * @param profile Validated household profile.
 * @param metrics Output of `computeMetrics(air, profile)`.
 */
export function fallbackPlan(air: AirReport, profile: Profile, metrics: Metrics): AiPlan {
  const { category, current, cigarettesPerDay, smogTrap } = air;
  const { indoor } = metrics;
  const trap = smogTrap ? " Calm wind and a shallow boundary layer are trapping smoke near the ground." : "";
  return {
    headline: `${category.label} air (AQI ${current.usAqi}) — ${category.advice}`,
    summary: `PM2.5 is ${current.pm25} µg/m³, roughly ${cigarettesPerDay} cigarettes a day for anyone breathing it.${trap}`,
    routine: buildRoutine(air, metrics, profile),
    indoorHacks: [
      ...STANDARD_HACKS,
      {
        title: "Purify one room well",
        how:
          profile.home.purifierCadr > 0
            ? `Run a ${indoor.purifierCadr} m³/h HEPA purifier in a closed ${indoor.roomM3} m³ room.`
            : `If you buy or build one (a DIY box fan + MERV-13 filter works too), run a ${indoor.purifierCadr} m³/h purifier in a closed ${indoor.roomM3} m³ room.`,
        impact: `Indoor PM2.5 drops from ~${indoor.closedNoPurifier} to ~${indoor.withPurifier} µg/m³.`,
      },
    ],
    alternatives: buildAlternatives(metrics, profile),
    alerts: buildAlerts(profile),
  };
}
