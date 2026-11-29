/** Orchestrates a plan or answer: metrics → prompt → LLM failover (Bedrock → Gemini) → validation → fallback. */
import type { AirReport } from "./air.ts";
import { createCache } from "./cache.ts";
import { fallbackPlan } from "./fallback.ts";
import { generateStructured, streamText, type ProviderName } from "./llm/index.ts";
import { errorFields, log } from "./log.ts";
import { computeMetrics } from "./metrics.ts";
import { buildAskPrompt, buildPlanPrompt, SYSTEM_PROMPT } from "./prompts.ts";
import { aiPlanSchema, planJsonSchema, type AiPlan, type Language, type Profile } from "./schemas.ts";

const PLAN_TTL_MS = 30 * 60_000;
const PLAN_CACHE_ENTRIES = 200;
const ASK_TEMPERATURE = 0.5;

/** Same household + place + hour + language → same plan for 30 min. Only successful AI plans are cached. */
const planCache = createCache<{ provider: ProviderName; data: AiPlan }>(PLAN_TTL_MS, PLAN_CACHE_ENTRIES);

/**
 * Personalised plan for a household. Never throws for model failures: falls back to the rule-based plan.
 * @returns The plan, the computed metrics it quotes, the air report, and which source wrote it.
 */
export async function generatePlan(air: AirReport, profile: Profile, language: Language) {
  const metrics = computeMetrics(air, profile);
  const key = JSON.stringify([air.location.lat, air.location.lon, air.current.time, language, profile]);
  try {
    const { provider, data: plan } = await planCache.get(key, () =>
      generateStructured(
        { system: SYSTEM_PROMPT, user: buildPlanPrompt(air, profile, metrics, language), jsonSchema: planJsonSchema },
        (raw) => aiPlanSchema.parse(raw),
      ),
    );
    return { source: provider, air, metrics, plan };
  } catch (error) {
    log.warn("all AI providers failed, using rule-based plan", errorFields(error));
    return { source: "fallback" as const, air, metrics, plan: fallbackPlan(air, profile, metrics) };
  }
}

/** Streams a grounded answer to a follow-up question. */
export function askStream(
  air: AirReport,
  question: string,
  language: Language,
  profile?: Profile,
): AsyncGenerator<string> {
  const metrics = profile && computeMetrics(air, profile);
  return streamText({
    system: SYSTEM_PROMPT,
    temperature: ASK_TEMPERATURE,
    user: buildAskPrompt({ air, question, language, profile, metrics }),
  });
}
