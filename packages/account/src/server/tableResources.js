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
    kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
    label: { type: "string", maxLength: 120, noTrim: true },
    madeBy: { type: "id", nullable: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** The fields every usage table keeps of a piece of work: what it used and what it cost at its provider. */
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
  kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
  userId: { type: "integer", search: true },
  workspaceId: { type: "integer", search: true }
});

/** usage_events
 * One AI call or computer day (D-56, D-73), kept 14 days for disputes and debugging in daily partitions: what it used
 * and what the provider charged for it (costNano, in nanodollars). Written and read only through the account
 * feature's own methods.
 */
export const usageEventSchema = Object.freeze({
  botId: { type: "id", nullable: true, search: true },
  botName: { type: "string", maxLength: 80, noTrim: true, nullable: true },
  cacheHitTokens: { type: "integer" },
  cacheMissTokens: { type: "integer" },
  costNano: { type: "integer" },
  createdAt: { type: "dateTime" },
  images: { type: "integer" },
  kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
  outputTokens: { type: "integer" },
  purpose: { type: "string", maxLength: 20, noTrim: true },
  seconds: { type: "integer" },
  servedBy: { type: "string", maxLength: 40, noTrim: true, nullable: true },
  state: { type: "string", maxLength: 12, noTrim: true, search: true },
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
 * A background job over the usage tables: archiving a month of daily totals; claimed by one server at a time, with
 * what it found.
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

/** push_devices
 * A browser or installed app a person allowed notifications on (D-133), by its push service address, with the keys its
 * notifications are sealed with and how many sends failed in a row. Read and written only through the account
 * feature's push, always for the signed-in person or the server's own sends.
 */
export const pushDeviceResource = defineTableResource({
  name: "pushDevices",
  tableName: "push_devices",
  ownership: "system",
  schema: {
    auth: { type: "string", maxLength: 100, noTrim: true, required: true },
    createdAt: { type: "dateTime" },
    endpoint: { type: "string", maxLength: 2000, noTrim: true, required: true, search: true },
    failures: { type: "integer" },
    label: { type: "string", maxLength: 120, noTrim: true },
    lastSentAt: { type: "dateTime", nullable: true },
    p256dh: { type: "string", maxLength: 200, noTrim: true, required: true },
    userId: { type: "integer", search: true }
  }
});

/** push_settings
 * What notifies a person (D-133): each kind of news on or off, whether the message's text shows, and quiet hours in
 * their time zone. No row is everything on, text shown, no quiet hours.
 */
export const pushSettingResource = defineTableResource({
  name: "pushSettings",
  tableName: "push_settings",
  ownership: "system",
  schema: {
    messages: { type: "boolean" },
    quietFrom: { type: "string", maxLength: 5, noTrim: true, nullable: true },
    quietTo: { type: "string", maxLength: 5, noTrim: true, nullable: true },
    results: { type: "boolean" },
    showText: { type: "boolean" },
    timeZone: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    updatedAt: { type: "dateTime" },
    userId: { type: "integer", search: true },
    waiting: { type: "boolean" }
  }
});

/** Every table resource this feature owns, in table order. */
export const TABLE_RESOURCES = Object.freeze([
  vaultItemResource,
  usageEventResource,
  usageDailyResource,
  usageMonthlyResource,
  usageTaskDailyResource,
  computerDayResource,
  usageJobResource,
  pushDeviceResource,
  pushSettingResource
]);
