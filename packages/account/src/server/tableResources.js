// The tables as JSKIT table resources, one per table, as the migrations make them. Row policies, search entries
// and hooks go in the owner feature's `owns` entries.
import { defineTableResource } from "@jskit-ai/resource-core/shared/tableResource";

/** vault_items
 * the home's vault (D-112): used in any chat of the home; made_by is who added it, null once their account goes
 */
export const vaultItemResource = defineTableResource({
  name: "vaultItems",
  tableName: "vault_items",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    data: { type: "object", additionalProperties: true },
    fingerprintedIv: { type: "string", maxLength: 40, noTrim: true, nullable: true },
    kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
    label: { type: "string", maxLength: 120, noTrim: true },
    madeBy: { type: "id", nullable: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** vault_home_keys
 * each home's own Vault key (D-264), stored only locked by its key keeper (`keeper`: "local", Mercbot's own, or a copy's)
 */
export const vaultHomeKeyResource = defineTableResource({
  name: "vaultHomeKeys",
  tableName: "vault_home_keys",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    keeper: { type: "string", maxLength: 40, noTrim: true, required: true, search: true },
    lockedKey: { type: "string", noTrim: true, required: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** vault_fingerprints
 * what a home keeps of each Vault value so a bot's posts are blanked of it without opening it (D-263): its length, a
 * keyed rolling tag and a keyed fingerprint, never the value; `retiredAt` once its item's value changed or the item was
 * deleted, kept so the old value stays blanked
 */
export const vaultFingerprintResource = defineTableResource({
  name: "vaultFingerprints",
  tableName: "vault_fingerprints",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    fingerprint: { type: "string", maxLength: 44, noTrim: true, required: true },
    itemId: { type: "id", nullable: true, search: true },
    length: { type: "integer", required: true },
    retiredAt: { type: "dateTime", nullable: true, search: true },
    tag: { type: "integer", required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/**
 * The fields every usage table's totals keep of the work they add up: what it used, what it cost at its providers where
 * they said (costNano), and how many AI calls' cost is unknown (unknownCostCalls, D-272), counted apart from it.
 */
const USED = Object.freeze({
  botId: { type: "integer", search: true },
  botName: { type: "string", maxLength: 80, noTrim: true, nullable: true },
  cacheHitTokens: { type: "integer" },
  cacheMissTokens: { type: "integer" },
  calls: { type: "integer" },
  costNano: { type: "integer" },
  estimatedCalls: { type: "integer" },
  images: { type: "integer" },
  outputTokens: { type: "integer" },
  seconds: { type: "integer" },
  unknownCostCalls: { type: "integer" },
  kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
  userId: { type: "integer", search: true },
  workspaceId: { type: "integer", search: true }
});

/** usage_events
 * One AI call or block of a computer's time awake (D-56, D-73, D-206), kept 14 days for disputes and debugging in daily
 * partitions: what it used and what the provider charged for it (costNano, in nanodollars; null when that's unknown,
 * D-272), and whether an AI call sent the start every home's bots share (sharedStart, D-274). Which AI path an AI call
 * was on (D-73, amended 7 Dec 2026): the chat it was for (chatId, chatKind: "direct", "room" or "app", and appId for an
 * app's chat) and the person's message whose turn caused it (turnId), each null for none. And the key it asked to be
 * routed by (startKey, its `prompt_cache_key`, or null for none, D-274), which tells which start it sent. Written and
 * read only through the account feature's own methods.
 */
export const usageEventSchema = Object.freeze({
  appId: { type: "string", maxLength: 24, noTrim: true, nullable: true },
  botId: { type: "id", nullable: true, search: true },
  botName: { type: "string", maxLength: 80, noTrim: true, nullable: true },
  cacheHitTokens: { type: "integer" },
  cacheMissTokens: { type: "integer" },
  chatId: { type: "id", nullable: true },
  chatKind: { type: "string", maxLength: 8, noTrim: true, nullable: true },
  costNano: { type: "integer", nullable: true },
  createdAt: { type: "dateTime" },
  images: { type: "integer" },
  kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
  outputTokens: { type: "integer" },
  purpose: { type: "string", maxLength: 20, noTrim: true },
  seconds: { type: "integer" },
  servedBy: { type: "string", maxLength: 40, noTrim: true, nullable: true },
  // Whether the call sent the start every home's bots' requests share (D-274): what keeps it in a provider's cache.
  sharedStart: { type: "boolean", search: true },
  // The key it asked its provider to route it by (D-274): the shared start's, a fixed start's, or none.
  startKey: { type: "string", maxLength: 80, noTrim: true, nullable: true },
  state: { type: "string", maxLength: 12, noTrim: true, search: true },
  turnId: { type: "id", nullable: true },
  userId: { type: "id", nullable: true, search: true },
  workspaceId: { type: "integer", search: true }
});

export const usageEventResource = defineTableResource({
  name: "usageEvents",
  tableName: "usage_events",
  ownership: "system",
  schema: usageEventSchema
});

/** usage_daily
 * The totals per home, day (UTC), bot, person and kind, where 0 is none (D-73): kept 13 months in monthly partitions,
 * then archived and dropped. Every finished piece of work adds to its row.
 */
export const usageDailySchema = Object.freeze({ ...USED, day: { type: "date", search: true } });

export const usageDailyResource = defineTableResource({
  name: "usageDaily",
  tableName: "usage_daily",
  ownership: "system",
  schema: usageDailySchema
});

/** usage_monthly
 * The same totals per home and month (UTC), kept for good (D-73): the account menu and a month's spending by bot and
 * kind read them.
 */
export const usageMonthlySchema = Object.freeze({ ...USED, month: { type: "date", search: true } });

export const usageMonthlyResource = defineTableResource({
  name: "usageMonthly",
  tableName: "usage_monthly",
  ownership: "system",
  schema: usageMonthlySchema
});

/** usage_tasks_daily
 * What each recurring task (a routine or a watch, by its kind and id) used per home and day (UTC), where user_id 0 is
 * none (D-132): how many times it ran, its AI calls and what they cost at their providers. Kept 13 months.
 */
export const usageTaskDailySchema = Object.freeze({
  calls: { type: "integer" },
  costNano: { type: "integer" },
  unknownCostCalls: { type: "integer" },
  day: { type: "date", search: true },
  runs: { type: "integer" },
  taskId: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
  taskKind: { type: "string", maxLength: 12, noTrim: true, required: true, search: true },
  userId: { type: "integer", search: true },
  workspaceId: { type: "integer", search: true }
});

export const usageTaskDailyResource = defineTableResource({
  name: "usageTasksDaily",
  tableName: "usage_tasks_daily",
  ownership: "system",
  schema: usageTaskDailySchema
});

/** computer_days
 * The day (UTC) each bot's computer was last counted for while computers were counted a day at a time (D-73), until
 * 2 Dec 2026; a computer's time awake is counted now, and nothing writes it.
 */
export const computerDaySchema = Object.freeze({
  computerId: { type: "integer", search: true },
  day: { type: "date" },
  workspaceId: { type: "integer", search: true }
});

export const computerDayResource = defineTableResource({
  name: "computerDays",
  tableName: "computer_days",
  ownership: "system",
  schema: computerDaySchema
});

/** usage_jobs
 * A background job every web server runs, claimed by one server at a time: archiving a month of daily totals
 * (`archive`), with what it found, an hour's upkeep of the homes' Vault keys (`vault-keys`, vaultKeys.js) and of the
 * other sealed values (`sealed-values`, sealedUpkeep.js), and a provider's warm-up turn (`warm-up`, warmUpLedger.js).
 */
const usageJobSchema = Object.freeze({
  claimedAt: { type: "dateTime" },
  details: { type: "object", additionalProperties: true },
  doneAt: { type: "dateTime", nullable: true },
  job: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
  period: { type: "string", maxLength: 10, noTrim: true, required: true, search: true },
  server: { type: "string", maxLength: 120, noTrim: true, search: true },
  state: { type: "string", maxLength: 12, noTrim: true, search: true }
});

export const usageJobResource = defineTableResource({
  name: "usageJobs",
  tableName: "usage_jobs",
  ownership: "system",
  schema: usageJobSchema
});

/** person_tours
 * The guided tours each person sees once (D-278), owned by the tours feature (ToursFeature.js): appsDue is the apps tour
 * due to them ("whats_new" for everyone there when the table came, "welcome" once a newer person has seen theirs),
 * appsSeenAt when they last saw or skipped it, null while it's due. One row per person (ux_person_tours_key).
 */
export const personTourResource = defineTableResource({
  name: "personTours",
  tableName: "person_tours",
  ownership: "user",
  schema: {
    appsDue: { type: "string", maxLength: 16, noTrim: true, nullable: true },
    appsSeenAt: { type: "dateTime", nullable: true },
    userId: { type: "id", hidden: true, search: true }
  }
});

/** person_countries
 * Each person's own country (CountryFeature.js), owned by the country feature: an ISO 3166-1 alpha-2 code from
 * countries.js, unset (no row) until they say; setAt when they last set it. One row per person (ux_person_countries_key).
 */
export const personCountryResource = defineTableResource({
  name: "personCountries",
  tableName: "person_countries",
  ownership: "user",
  schema: {
    country: { type: "string", minLength: 2, maxLength: 2, noTrim: true, required: true },
    setAt: { type: "dateTime" },
    userId: { type: "id", hidden: true, search: true }
  }
});

/**
 * Every table resource the account feature owns (AccountFeature.js), in table order: person_tours is the tours feature's,
 * person_countries the country feature's.
 */
export const TABLE_RESOURCES = Object.freeze([
  vaultItemResource,
  vaultHomeKeyResource,
  vaultFingerprintResource,
  usageEventResource,
  usageDailyResource,
  usageMonthlyResource,
  usageTaskDailyResource,
  computerDayResource,
  usageJobResource
]);
