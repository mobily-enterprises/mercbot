import { kindOfProvider } from "./providers/index.js";

// What an AI call cost at its provider (D-56, D-73, D-272). Money is whole nanodollars (a billionth of a dollar), which
// JavaScript holds exactly up to about $9 million, and only a total shown to a person is rounded. Mercbot keeps no
// price list of its own: a call's cost is what its provider reported for it (DeepInfra's estimated_cost), and is
// unknown (null) when the provider reports none. A copy built on Mercbot that knows its providers' prices records its
// own figure through its own recorder (`mercbot.usage-recorder`).

const NANO_PER_DOLLAR = 1e9;
// A price per million tokens, in dollars, is this many nanodollars a token.
export const NANO_PER_TOKEN_AT_ONE_DOLLAR_A_MILLION = 1000;

/** Dollars as whole nanodollars. */
export const toNano = (dollars) => Math.round(Number(dollars || 0) * NANO_PER_DOLLAR);

/** The kind of AI a provider serves (D-72); an unknown one counts as premium. */
export function kindOf(provider) {
  return kindOfProvider(provider) || "premium";
}

/**
 * What the provider said an AI call cost, in nanodollars, or null when it said nothing: the cost is then unknown, never
 * counted as $0 (D-272).
 * @param {{ reportedCost?: number }} usage
 * @returns {number | null}
 */
export function reportedCostNano(usage) {
  return Number.isFinite(usage?.reportedCost) ? toNano(usage.reportedCost) : null;
}

/**
 * What some tokens of an AI call cost, in nanodollars, as Mercbot's own recorder counts them (usage.js): what the
 * provider reported, or null, unknown, before any call or when it reported nothing. A bot's Knowledge shows what it
 * adds to a message with it (D-107) and a discussion counts its own calls by it (D-115); both say "unknown" for null.
 * @param {{ workspaceId?: string, kind?: string, provider?: string, cacheHit?: number, cacheMiss?: number, output?: number, reportedCost?: number }} usage
 * @returns {Promise<number | null>}
 */
export async function estimateAtProvider({ reportedCost }) {
  return reportedCostNano({ reportedCost });
}
