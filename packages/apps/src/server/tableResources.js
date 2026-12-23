// The tables as JSKIT table resources, one per table, as the migrations make them. Row policies, search entries
// and hooks go in the owner feature's `owns` entries.
import { defineTableResource } from "@jskit-ai/resource-core/shared/tableResource";

/** apps */
export const appResource = defineTableResource({
  name: "apps",
  tableName: "apps",
  ownership: "workspace",
  schema: {
    id: { type: "string", primary: true, maxLength: 24, noTrim: true, required: true },
    color: { type: "string", maxLength: 16, noTrim: true },
    // The connected apps (plugin ids, and "ai" for bots and pictures) its scripts may use, as owners and admins chose
    // (D-136); an app that has any is never public (ck_apps_connected_internal).
    connectedAccess: { type: "array" },
    // What its jobs and public forms may send without a button press (D-137), as owners and admins set it: { notify,
    // email, account, daily }; null is nothing.
    sending: { type: "object", nullable: true, additionalProperties: true },
    createdAt: { type: "dateTime" },
    draftVersionId: { type: "id", nullable: true, search: true },
    icon: { type: "string", maxLength: 40, noTrim: true },
    picture: { type: "string", maxLength: 500, noTrim: true, nullable: true },
    kind: { type: "string", maxLength: 8, noTrim: true, search: true },
    liveVersionId: { type: "id", nullable: true, search: true },
    madeByBotId: { type: "id", nullable: true, search: true },
    // The bot a ready-made app comes with (D-144): its scripts' AI work goes to it; null, the home's main bot.
    botId: { type: "id", nullable: true },
    madeByUserId: { type: "id", nullable: true, search: true },
    name: { type: "string", maxLength: 80, noTrim: true, required: true, search: true },
    publicAt: { type: "dateTime", nullable: true },
    retiredAt: { type: "dateTime", nullable: true },
    slug: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    // The ready-made template it was made from, and that template's version when it was made or last updated (D-130).
    templateKey: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    templateVersion: { type: "string", maxLength: 32, noTrim: true, nullable: true },
    // The ids of its template's upgrades it has run, or never needed, having been installed after them (D-169).
    templateUpgrades: { type: "array" },
    // When a change to its screens or scripts not from its template was first saved: a fork, which no longer follows it.
    forkedAt: { type: "dateTime", nullable: true },
    // A copy that started fresh: its number, which its own tables carry (templateCopies.js).
    templateCopy: { type: "integer", nullable: true },
    theme: { type: "object", nullable: true, additionalProperties: true },
    updatedAt: { type: "dateTime" },
    visibility: { type: "string", maxLength: 16, noTrim: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_versions */
export const appVersionResource = defineTableResource({
  name: "appVersions",
  tableName: "app_versions",
  ownership: "workspace",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    createdAt: { type: "dateTime" },
    createdBy: { type: "object", additionalProperties: true },
    definition: { type: "object", required: true, additionalProperties: true },
    // The app guide for this version (D-147, appGuide.js), written as it's saved or published; null before.
    guide: { type: "string", noTrim: true, nullable: true },
    // The app's scripts as this version went live (D-139), which restoring it brings back; null before scripts had drafts.
    scripts: { type: "array", nullable: true },
    kind: { type: "string", maxLength: 16, noTrim: true, search: true },
    number: { type: "integer", nullable: true },
    publishedAt: { type: "dateTime", nullable: true },
    summary: { type: "string", noTrim: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_scripts */
export const appScriptResource = defineTableResource({
  name: "appScripts",
  tableName: "app_scripts",
  ownership: "workspace",
  schema: {
    id: { type: "string", primary: true, maxLength: 24, noTrim: true, required: true },
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    code: { type: "string", noTrim: true, required: true, search: true },
    createdBy: { type: "object", required: true, additionalProperties: true },
    cursor: { type: "string", nullable: true },
    // The app's draft's script (D-139), tried in its preview and live once it's published; `removed`: the draft takes the
    // live one away.
    draft: { type: "boolean" },
    removed: { type: "boolean" },
    enabled: { type: "boolean" },
    key: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    kind: { type: "string", maxLength: 16, noTrim: true, search: true },
    nextRunAt: { type: "dateTime", nullable: true },
    // A job's person for connected apps (D-136): who saved it or switched it on; null once they left the home.
    runsAsUserId: { type: "id", nullable: true, search: true },
    settings: { type: "object", additionalProperties: true },
    summary: { type: "string", noTrim: true, required: true },
    tests: { type: "array" },
    updatedAt: { type: "dateTime" },
    version: { type: "integer" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_script_runs */
export const appScriptRunResource = defineTableResource({
  name: "appScriptRuns",
  tableName: "app_script_runs",
  ownership: "workspace",
  schema: {
    calls: { type: "integer" },
    error: { type: "string", noTrim: true, nullable: true },
    log: { type: "string", noTrim: true, nullable: true },
    ms: { type: "integer" },
    ok: { type: "boolean", required: true },
    scriptId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    startedAt: { type: "dateTime" },
    via: { type: "object", additionalProperties: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_script_rounds */
export const appScriptRoundResource = defineTableResource({
  name: "appScriptRounds",
  tableName: "app_script_rounds",
  ownership: "workspace",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    createdAt: { type: "dateTime" },
    failed: { type: "integer", required: true },
    failures: { type: "array" },
    passed: { type: "integer", required: true },
    round: { type: "integer", required: true },
    scriptKey: { type: "string", maxLength: 64, noTrim: true, required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_watches
 * a watch of a bot in a chat (chat_bot_id, D-112), run as the person who made it (created_by)
 */
export const appWatcheResource = defineTableResource({
  name: "appWatches",
  tableName: "app_watches",
  ownership: "workspace",
  schema: {
    chatBotId: { type: "id", required: true, search: true },
    condition: { type: "string", noTrim: true, nullable: true },
    createdAt: { type: "dateTime" },
    createdBy: { type: "integer", nullable: true },
    cursor: { type: "string", required: true },
    enabled: { type: "boolean" },
    instructions: { type: "string", noTrim: true, required: true },
    lastRunAt: { type: "dateTime", nullable: true },
    name: { type: "string", maxLength: 120, noTrim: true, required: true, search: true },
    on: { type: "string", maxLength: 16, noTrim: true, required: true },
    // Why Mercbot paused it by itself (watches.js PAUSED_BECAUSE's keys, which ck_app_watches_pause_reason holds it to):
    // null when it runs, or a person or its limit paused it.
    pauseReason: {
      type: "string",
      maxLength: 32,
      noTrim: true,
      nullable: true,
      enum: ["table_removed", "table_private", "maker_left", "bot_archived", "chat_archived", "read_failed"]
    },
    runsHourStart: { type: "dateTime", nullable: true },
    runsInHour: { type: "integer" },
    // Claims running whose changed records failed to be read (watches.js READ_TRIES pauses it, "read_failed").
    readFailures: { type: "integer" },
    tableId: { type: "string", maxLength: 24, noTrim: true, required: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_tables */
export const appTableResource = defineTableResource({
  name: "appTables",
  tableName: "app_tables",
  ownership: "workspace",
  schema: {
    id: { type: "string", primary: true, maxLength: 24, noTrim: true, required: true },
    // Who may read and change its records (D-138): { read, change, people }; null is everyone.
    access: { type: "object", nullable: true, additionalProperties: true },
    createdAt: { type: "dateTime" },
    key: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    label: { type: "string", maxLength: 120, noTrim: true, required: true },
    obsoleteAt: { type: "dateTime", nullable: true },
    // The table's own options (D-334), by field ids: its `repeat` (shared/repeats.js), its `checks` across its fields
    // (shared/tableChecks.js), its fields `unique` together (shared/uniqueTogether.js) and `noOverlap`, the ranges it
    // refuses to let overlap (shared/noOverlap.js); null is none.
    options: { type: "object", nullable: true, additionalProperties: true },
    titleFieldId: { type: "string", maxLength: 24, noTrim: true, nullable: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_fields */
export const appFieldResource = defineTableResource({
  name: "appFields",
  tableName: "app_fields",
  ownership: "workspace",
  schema: {
    id: { type: "string", primary: true, maxLength: 24, noTrim: true, required: true },
    createdAt: { type: "dateTime" },
    key: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    label: { type: "string", maxLength: 120, noTrim: true, required: true },
    obsoleteAt: { type: "dateTime", nullable: true },
    options: { type: "object", additionalProperties: true },
    position: { type: "integer" },
    tableId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    type: { type: "string", maxLength: 16, noTrim: true, required: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_settings
 * surrogateId (workspace_id)
 */
export const appSettingResource = defineTableResource({
  name: "appSettings",
  tableName: "app_settings",
  ownership: "workspace",
  schema: {
    builderBotId: { type: "id", nullable: true, search: true },
    // When the home got its starter apps, Contacts and To-dos (D-130): once, at its first open.
    starterAppsAt: { type: "dateTime", nullable: true },
    // When the home got Calendar, the sample app (D-277), or found it had one: once, never again after it's removed.
    sampleCalendarAt: { type: "dateTime", nullable: true },
    // When a server took the home's turn to add each (starterApps.js, D-19): another takes it once it's ten minutes old.
    starterAppsClaimedAt: { type: "dateTime", nullable: true },
    sampleCalendarClaimedAt: { type: "dateTime", nullable: true },
    // The home's time zone for its apps (D-140): "today", a job's day, weeks and months in totals; null is UTC.
    timeZone: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    // The home's currency for its apps' money (an ISO 4217 code, "EUR"): its owner's as the home is made; null shows it bare.
    currency: { type: "string", maxLength: 3, noTrim: true, nullable: true },
    createdAt: { type: "dateTime" },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_themes
 * surrogateId (workspace_id)
 */
export const appThemeResource = defineTableResource({
  name: "appThemes",
  tableName: "app_themes",
  ownership: "workspace",
  schema: {
    theme: { type: "object", required: true, additionalProperties: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_pins
 * surrogateId (workspace_id, user_id, app_id)
 */
export const appPinResource = defineTableResource({
  name: "appPins",
  tableName: "app_pins",
  ownership: "workspace_user",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    position: { type: "integer" },
    userId: { type: "id", hidden: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** home_app_pins
 * surrogateId (workspace_id, app_id)
 * The home's pinned apps (D-35, 2026-12-07): one ordered list a home, the same for everyone in it. app_pins, the
 * person's own pins before, is kept as it was and no longer read.
 */
export const homeAppPinResource = defineTableResource({
  name: "homeAppPins",
  tableName: "home_app_pins",
  ownership: "workspace",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    position: { type: "integer" },
    createdAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** audit_events */
export const auditEventResource = defineTableResource({
  name: "auditEvents",
  tableName: "audit_events",
  ownership: "workspace",
  // A watch reads its table's changes a thousand at a time (watches.js).
  queryMaxLimit: 1000,
  schema: {
    action: { type: "string", maxLength: 16, noTrim: true, required: true },
    actor: { type: "object", required: true, additionalProperties: true },
    // The actor's id, set from `actor` by the database on every write (20270205120000_audit_events_actor_id.cjs): the
    // Activity filter lists its distinct values (auditReads.js actorsListed).
    actorId: { type: "string", noTrim: true, nullable: true },
    at: { type: "dateTime" },
    changes: { type: "object", additionalProperties: true },
    recordId: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    tableId: { type: "string", maxLength: 24, noTrim: true, nullable: true },
    via: { type: "object", additionalProperties: true },
    workspaceId: { type: "id", hidden: true, search: true },
    xid: { type: "xid8", nullable: true }
  }
});

/** app_jobs
 * queued by apps, claimed by the bots app job runner through apps.jobs (system scope)
 */
export const appJobResource = defineTableResource({
  name: "appJobs",
  tableName: "app_jobs",
  ownership: "workspace",
  schema: {
    // The app whose script queued AI work (D-136); null for watches, hand-offs and commands.
    appId: { type: "string", maxLength: 24, noTrim: true, nullable: true, search: true },
    attempts: { type: "integer" },
    botId: { type: "id", required: true, search: true },
    // The bot in a chat it runs for (D-112); null for an app's own job, which no chat asked for.
    chatBotId: { type: "id", nullable: true, search: true },
    claimedAt: { type: "dateTime", nullable: true },
    createdAt: { type: "dateTime" },
    // Why AI work failed, for the app's people.
    error: { type: "string", noTrim: true, nullable: true },
    finishedAt: { type: "dateTime", nullable: true },
    kind: { type: "string", maxLength: 16, noTrim: true, required: true, search: true },
    leaseUntil: { type: "dateTime", nullable: true },
    prompt: { type: "string", noTrim: true, required: true },
    runAfter: { type: "dateTime" },
    runId: { type: "string", maxLength: 36, noTrim: true, nullable: true, search: true },
    status: { type: "string", maxLength: 16, noTrim: true, search: true },
    steps: { type: "array", nullable: true },
    // When the person it runs for asked its run to stop (D-172): its bot's Stop in the chat.
    stopAskedAt: { type: "dateTime", nullable: true },
    title: { type: "string", maxLength: 200, noTrim: true, required: true },
    userId: { type: "id", nullable: true, search: true },
    watchId: { type: "id", nullable: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_web_access */
export const appWebAccessResource = defineTableResource({
  name: "appWebAccess",
  tableName: "app_web_access",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    createdBy: { type: "object", required: true, additionalProperties: true },
    headers: { type: "object", nullable: true, additionalProperties: true },
    origin: { type: "string", maxLength: 255, noTrim: true, required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_connected_confirms
 * a pressed button's change in a connected app waiting for its person to confirm it (D-136, scriptConnected.js)
 */
export const appConnectedConfirmResource = defineTableResource({
  name: "appConnectedConfirms",
  tableName: "app_connected_confirms",
  ownership: "workspace",
  schema: {
    actionId: { type: "string", maxLength: 64, noTrim: true, required: true },
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    args: { type: "object", additionalProperties: true },
    createdAt: { type: "dateTime" },
    pluginId: { type: "string", maxLength: 64, noTrim: true, required: true },
    question: { type: "string", noTrim: true, required: true },
    scriptKey: { type: "string", maxLength: 64, noTrim: true, required: true },
    usedAt: { type: "dateTime", nullable: true },
    userId: { type: "id", required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_send_counts
 * what an app sent on a day without a button press, by what (D-137, appSending.js)
 */
export const appSendCountResource = defineTableResource({
  name: "appSendCounts",
  tableName: "app_send_counts",
  ownership: "workspace",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    count: { type: "integer" },
    day: { type: "date", required: true, search: true },
    what: { type: "string", maxLength: 300, noTrim: true, required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_sequences
 * each sequence field's counter (D-334, sequences.js): the number its table's next record gets, the home's own
 * (`copyId` '') or a practice copy's
 */
export const appSequenceResource = defineTableResource({
  name: "appSequences",
  tableName: "app_sequences",
  ownership: "workspace",
  schema: {
    copyId: { type: "string", maxLength: 24, noTrim: true, search: true },
    fieldId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    next: { type: "integer", required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_reminders
 * a date-and-time field's reminder of one record (D-334, reminders.js): its moment, when it goes, and when it was sent
 */
export const appReminderResource = defineTableResource({
  name: "appReminders",
  tableName: "app_reminders",
  ownership: "workspace",
  schema: {
    at: { type: "dateTime", required: true },
    dueAt: { type: "dateTime", required: true },
    fieldId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    recordId: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    sentAt: { type: "dateTime", nullable: true },
    tableId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_practices
 * a draft's practice copy (D-71): its records are AnyAPI's, under the copy's own tenant
 */
export const appPracticeResource = defineTableResource({
  name: "appPractices",
  tableName: "app_practices",
  ownership: "workspace",
  schema: {
    id: { type: "string", primary: true, maxLength: 24, noTrim: true, required: true },
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    copied: { type: "array" },
    createdAt: { type: "dateTime" },
    usedAt: { type: "dateTime" },
    versionId: { type: "id", required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_webhooks
 * an address an app's script opened for another service to call (D-213, appWebhooks.js)
 */
export const appWebhookResource = defineTableResource({
  name: "appWebhooks",
  tableName: "app_webhooks",
  ownership: "workspace",
  schema: {
    appId: { type: "string", maxLength: 24, noTrim: true, required: true, search: true },
    closedAt: { type: "dateTime", nullable: true },
    createdAt: { type: "dateTime" },
    generation: { type: "integer" },
    name: { type: "string", maxLength: 40, noTrim: true, required: true, search: true },
    tableId: { type: "string", maxLength: 24, noTrim: true, required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** app_webhook_calls
 * each call to an app's webhook, once by its key, for its limits and its repeats (D-213, appWebhooks.js)
 */
export const appWebhookCallResource = defineTableResource({
  name: "appWebhookCalls",
  tableName: "app_webhook_calls",
  ownership: "workspace",
  schema: {
    dedupeKey: { type: "string", maxLength: 200, noTrim: true, required: true, search: true },
    receivedAt: { type: "dateTime" },
    webhookId: { type: "id", required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** layer_links
 * a home's linked calendar or address book, and its turn to be brought up to date (D-254, layerSchedule.js)
 */
export const layerLinkResource = defineTableResource({
  name: "layerLinks",
  tableName: "layer_links",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    kind: { type: "string", maxLength: 20, noTrim: true, required: true, search: true },
    leaseToken: { type: "string", maxLength: 64, noTrim: true, nullable: true, search: true },
    leaseUntil: { type: "dateTime", nullable: true },
    linkedByUserId: { type: "id", nullable: true },
    nextSyncAt: { type: "dateTime" },
    recordId: { type: "string", maxLength: 64, noTrim: true, required: true, search: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** layer_homes
 * a home whose linked calendars and address books the layers' schedule looks for, and its next look (D-254, layerSchedule.js)
 */
export const layerHomeResource = defineTableResource({
  name: "layerHomes",
  tableName: "layer_homes",
  ownership: "workspace",
  schema: {
    createdAt: { type: "dateTime" },
    nextLookAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** Every table resource this feature owns. */
export const TABLE_RESOURCES = Object.freeze([
  appResource,
  appVersionResource,
  appScriptResource,
  appScriptRunResource,
  appScriptRoundResource,
  appWatcheResource,
  appTableResource,
  appFieldResource,
  appSettingResource,
  appThemeResource,
  appPinResource,
  homeAppPinResource,
  auditEventResource,
  appJobResource,
  appWebAccessResource,
  appPracticeResource,
  appConnectedConfirmResource,
  appSendCountResource,
  appSequenceResource,
  appReminderResource,
  appWebhookResource,
  appWebhookCallResource,
  layerLinkResource,
  layerHomeResource
]);
