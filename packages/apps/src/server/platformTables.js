import {
  appConnectedConfirmResource,
  appFieldResource,
  appJobResource,
  appPracticeResource,
  appResource,
  appScriptResource,
  appSendCountResource,
  appSequenceResource,
  appReminderResource,
  appTableResource,
  appVersionResource,
  appWatcheResource,
  appWebAccessResource,
  appWebhookCallResource,
  appWebhookResource,
  layerLinkResource,
  layerHomeResource,
  auditEventResource
} from "./tableResources.js";
import { likeLiteral } from "@local/account/like-literal";
import { SEALED_COLUMN_SEARCH } from "@local/account/vault-crypto";

// The apps platform's own filters, beside each resource's `search: true` fields. Like every filter,
// they only narrow the rows the call's context reaches.

/** Whether a timestamp is set: `retired: false` selects the rows whose `retiredAt` is null. */
const isSet = (field) => ({
  type: "boolean",
  applyFilter(query, set, { column }) {
    if (set) query.whereNotNull(column(field));
    else query.whereNull(column(field));
  }
});

/** A timestamp that has come (`due: true`), on the database's clock. */
const hasCome = (field) => ({
  type: "boolean",
  applyFilter(query, due, { column }) {
    if (due) query.whereRaw("?? <= now()", [column(field)]);
  }
});

/** How often the layers' schedule brings a linked calendar or book up to date when no notice says it changed (D-254). */
export const LAYER_TURN_SECONDS = 15 * 60;

/**
 * A link whose turn a calendar's notice may bring forward (`floor`, seconds; layerSchedule.js `notice`): its turn not
 * come yet, and its last turn, which put the next one LAYER_TURN_SECONDS on, at least `floor` seconds ago, on the
 * database's clock. A turn further on than the schedule's own may be. So notices bring a calendar's turn forward once a
 * `floor` at most, however many come.
 */
const turnForwardable = (field) => ({
  type: "integer",
  applyFilter(query, floor, { column }) {
    query.whereRaw("?? > now()", [column(field)]).where((either) => either
      .whereRaw("?? <= now() + make_interval(secs => ?)", [column(field), LAYER_TURN_SECONDS - Number(floor)])
      .orWhereRaw("?? > now() + make_interval(secs => ?)", [column(field), LAYER_TURN_SECONDS]));
  }
});

/** A lease that is free (`free: true`): none, or ended, on the database's clock. */
const leaseFree = (field) => ({
  type: "boolean",
  applyFilter(query, free, { column }) {
    if (free) query.where((either) => either.whereNull(column(field)).orWhereRaw("?? <= now()", [column(field)]));
  }
});

const enabled = { type: "boolean", actualField: "enabled", filterOperator: "=" };

// The actions a rule runs on when its settings name none (scriptChecks.js).
const RULE_ACTIONS = Object.freeze(["create", "update"]);

const appSearch = Object.freeze({
  retired: isSet("retiredAt"),
  // `live: true`: the apps and views that have a published version.
  live: isSet("liveVersionId"),
  // The app made from a ready-made template (D-130), by its key, and every app made from one.
  templateKey: { type: "string", actualField: "templateKey", filterOperator: "=" },
  fromTemplate: isSet("templateKey"),
  // A link or route names an app by slug or id.
  slugOrId: {
    type: "string",
    applyFilter(query, value, { column }) {
      query.where((either) => either.where(column("slug"), value).orWhere(column("id"), value));
    }
  },
  // A new app's slug and the ones numbered after it ("deals", "deals-2"...). Slugs hold only a–z, 0–9 and "-".
  slugFamily: {
    type: "string",
    applyFilter(query, base, { column }) {
      query.where((family) => family.where(column("slug"), base).orWhereLike(column("slug"), `${base}-%`));
    }
  },
  // Views by their keys (an app's copies and the view parts it shows).
  slugs: { type: "array", items: { type: "string" }, actualField: "slug", filterOperator: "in" },
  // An app by its whole name, any case (go_to: "take me to Recipes").
  nameInAnyCase: {
    type: "string",
    applyFilter(query, name, { column }) {
      query.whereRaw("lower(??) = lower(?)", [column("name"), name]);
    }
  },
  // Views by part of their name, any case (the bots' library search).
  nameHas: {
    type: "string",
    applyFilter(query, text, { column }) {
      query.whereILike(column("name"), `%${likeLiteral(text)}%`);
    }
  }
});

const appVersionSearch = Object.freeze({
  published: isSet("publishedAt"),
  // Several apps' versions at once (removing a field: each app's next number).
  appIds: { type: "array", items: { type: "string" }, actualField: "appId", filterOperator: "in" },
  // The version list's next page: the versions older than the last one shown.
  beforeId: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.where(column("id"), "<", id);
    }
  }
});

const appTableSearch = Object.freeze({
  obsolete: isSet("obsoleteAt"),
  // A table by id or by any of its keys, obsolete ones too.
  idOrKey: {
    type: "string",
    applyFilter(query, value, { column }) {
      query.where((either) => either.where(column("id"), value).orWhere(column("key"), value));
    }
  },
  // The tables any of whose ids or keys is one of these, obsolete ones too: a new table's key and its links' targets, read
  // together as it is made (registry.js createTable).
  idsOrKeys: {
    type: "array",
    items: { type: "string" },
    applyFilter(query, values, { column }) {
      query.where((either) => either.whereIn(column("id"), values).orWhereIn(column("key"), values));
    }
  },
  // A table by id (obsolete too) or by its live key.
  idOrLiveKey: {
    type: "string",
    applyFilter(query, value, { column }) {
      query.where((either) =>
        either.where(column("id"), value).orWhere((live) => live.where(column("key"), value).whereNull(column("obsoleteAt"))));
    }
  }
});

const appFieldSearch = Object.freeze({
  obsolete: isSet("obsoleteAt"),
  type: { type: "string", actualField: "type", filterOperator: "=" }
});

// The rows of apps still in the home (`appLive: true`): a removed app's scripts don't run (D-149) and its webhooks
// take no calls (D-213), again once it's brought back. Through the apps' own join source, so a read across homes reads
// each row's app.
const appLive = Object.freeze({
  type: "boolean",
  joinSources: { app: ({ owned }) => owned.apps },
  applyFilter(query, live, { column, joinSource }) {
    const app = joinSource("app");
    const removed = app.query.whereRaw("?? = ??", [app.column("id"), column("appId")]).whereNotNull(app.column("retiredAt"));
    if (live) query.whereNotExists(removed);
    else query.whereExists(removed);
  }
});

const appScriptSearch = Object.freeze({
  enabled,
  appLive,
  // The app's draft's scripts (D-139), or its live ones.
  draft: { type: "boolean", actualField: "draft", filterOperator: "=" },
  // Several of an app's scripts by key (a template's, saved together).
  keys: { type: "array", items: { type: "string" }, actualField: "key", filterOperator: "in" },
  due: hasCome("nextRunAt"),
  // A rule's table (settings.table, by id).
  ruleTable: {
    type: "string",
    applyFilter(query, tableId, { column }) {
      query.whereRaw("??->>'table' = ?", [column("settings"), tableId]);
    }
  },
  // A rule that runs on this action (settings.on; create and update when it names none).
  ruleOn: {
    type: "string",
    applyFilter(query, action, { column }) {
      query.whereRaw("jsonb_exists(coalesce(??->'on', ?::jsonb), ?)", [column("settings"), JSON.stringify(RULE_ACTIONS), action]);
    }
  }
});

const appJobSearch = Object.freeze({
  due: hasCome("runAfter"),
  // An app's batches for a bot still to do (queued or running): its limit on work at once (D-136).
  batchActive: {
    type: "boolean",
    applyFilter(query, _active, { column }) {
      query.where(column("kind"), "ai_batch").whereIn(column("status"), ["queued", "running"]);
    }
  },
  // A job still to do or in progress (queued or running): when the runner looks next (appJobs.js nextDue, D-222), read
  // by ix_app_jobs_due (status, run_after).
  open: {
    type: "boolean",
    applyFilter(query, _open, { column }) {
      query.whereIn(column("status"), ["queued", "running"]);
    }
  },
  // The running jobs of the bots in chats given: what a person's Stop there reaches (D-172).
  runningIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.where(column("status"), "running").whereIn(column("chatBotId"), ids.map(String));
    }
  },
  // Of those, the ones a server is still doing, holding their lease: a task whose server stopped renewing it (stalled)
  // is nobody's work until another server takes it over, so it never refuses a person's Stop (D-172).
  workingIn: {
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.where(column("status"), "running").whereIn(column("chatBotId"), ids.map(String))
        .where((held) => held.whereNull(column("leaseUntil")).orWhereRaw("?? >= now()", [column("leaseUntil")]));
    }
  },
  // A finished job (done or failed) due and finished before a moment: what the prune deletes (Q14). Its status and due
  // time are read by ix_app_jobs_due (status, run_after).
  finishedBefore: {
    type: "dateTime",
    applyFilter(query, before, { column }) {
      query.whereIn(column("status"), ["done", "failed"]).where(column("runAfter"), "<", before).where(column("finishedAt"), "<", before);
    }
  },
  // A running job whose server stopped renewing its lease (the bots' app job runner takes it over).
  stalled: {
    type: "boolean",
    applyFilter(query, _stalled, { column }) {
      query.where(column("status"), "running").whereNotNull(column("leaseUntil")).whereRaw("?? < now()", [column("leaseUntil")]);
    }
  }
});

// A practice copy left unused since a moment (the sweep's seven days).
const appPracticeSearch = Object.freeze({
  usedBefore: { type: "dateTime", actualField: "usedAt", filterOperator: "<" }
});

const appWatchSearch = Object.freeze({
  enabled,
  // The watches of the bots in chats given: a chat's, a bot's (watches.list), an archived bot's to pause (D-108).
  chatBotIds: { type: "array", items: { type: "id" }, actualField: "chatBotId", filterOperator: "in" },
  // The watches a person made, which pause when they leave the home (R2).
  createdBy: { type: "integer", actualField: "createdBy", filterOperator: "=" }
});

// The audit trail's: a record's history and the Activity filters.
const auditSearch = Object.freeze({
  tableId: { type: "string", actualField: "tableId", filterOperator: "=" },
  recordId: { type: "string", actualField: "recordId", filterOperator: "=" },
  // Several records' entries (with tableId, ix_audit_events_record): the ones that go with records deleted for good (accountLayers.js).
  recordIds: { type: "array", items: { type: "string" }, actualField: "recordId", filterOperator: "in" },
  actions: { type: "array", items: { type: "string" }, actualField: "action", filterOperator: "in" },
  // What a watch reads: the entries a transaction wrote between its cursor and the change horizon (the xid8 stamp).
  changedSince: { type: "xid8", actualField: "xid", filterOperator: ">=" },
  changedBefore: { type: "xid8", actualField: "xid", filterOperator: "<" },
  viaApp: {
    type: "string",
    applyFilter(query, appId, { column }) {
      query.whereRaw("??->>'appId' = ?", [column("via"), appId]);
    }
  },
  // An app's proposals to BotApps (D-300), on their own index (ix_audit_events_proposed), whose predicate this is.
  proposed: {
    type: "boolean",
    applyFilter(query, proposed, { column }) {
      if (proposed) query.whereRaw("(??->>'proposed') IS NOT NULL", [column("changes")]);
    }
  },
  // The entries that still hold a value for any of these fields (ids), as anything but [null, null]: those an upgrade's
  // clear blanks (dataUpgrades.js), with tableId on ix_audit_events_watch.
  holdsAny: {
    type: "array",
    items: { type: "string" },
    applyFilter(query, fieldIds, { column }) {
      query.whereRaw(
        "exists (select 1 from jsonb_array_elements_text(?::jsonb) as held(id) where coalesce(?? -> held.id, '[null, null]'::jsonb) <> '[null, null]'::jsonb)",
        [JSON.stringify(fieldIds), column("changes")]
      );
    }
  },
  actorId: {
    type: "string",
    applyFilter(query, actorId, { column }) {
      query.whereRaw("??->>'id' = ?", [column("actor"), actorId]);
    }
  },
  atFrom: { type: "dateTime", actualField: "at", filterOperator: ">=" },
  atBefore: { type: "dateTime", actualField: "at", filterOperator: "<" },
  // Activity's next page: the entries older than the last one shown.
  beforeId: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.where(column("id"), "<", id);
    }
  },
  // A watch's next page: the entries after the last one it read.
  afterId: {
    type: "id",
    applyFilter(query, id, { column }) {
      query.where(column("id"), ">", id);
    }
  }
});

const PLATFORM_OWNS = Object.freeze([
  { resource: appResource, searchSchema: appSearch },
  { resource: appVersionResource, searchSchema: appVersionSearch },
  { resource: appScriptResource, searchSchema: appScriptSearch },
  // A watch and a job of a bot in a chat are read by whoever may read that chat (the bots' chat rule, D-112).
  {
    resource: appWatcheResource,
    searchSchema: appWatchSearch,
    rowPolicy: ({ requires, ...args }) => requires.records.rules.chatBotRule(args)
  },
  { resource: appTableResource, searchSchema: appTableSearch },
  { resource: appFieldResource, searchSchema: appFieldSearch },
  { resource: auditEventResource, searchSchema: auditSearch },
  { resource: appJobResource, searchSchema: appJobSearch, rowPolicy: ({ requires, ...args }) => requires.records.rules.chatBotRule(args, "chatBotId", { nullable: true }) },
  { resource: appPracticeResource, searchSchema: appPracticeSearch },
  // A change waiting for its person (scriptConnected.js): taken once while fresh, cleared once stale.
  {
    resource: appConnectedConfirmResource,
    searchSchema: {
      used: isSet("usedAt"),
      createdFrom: { type: "dateTime", actualField: "createdAt", filterOperator: ">=" },
      createdBefore: { type: "dateTime", actualField: "createdAt", filterOperator: "<" }
    }
  },
  // An app's webhook addresses (appWebhooks.js): a removed app's answer no more.
  { resource: appWebhookResource, searchSchema: { appLive } },
  // A webhook's calls (appWebhooks.js): those of the last so many seconds, which its limits count, and those older than
  // so many days, removed, each on the database's clock (D-15), never a server's own.
  {
    resource: appWebhookCallResource,
    searchSchema: {
      receivedWithinSeconds: {
        type: "integer",
        applyFilter(query, seconds, { column }) {
          query.whereRaw("?? >= now() - make_interval(secs => ?)", [column("receivedAt"), Number(seconds)]);
        }
      },
      receivedDaysAgo: {
        type: "integer",
        applyFilter(query, days, { column }) {
          query.whereRaw("?? < now() - make_interval(days => ?)", [column("receivedAt"), Number(days)]);
        }
      }
    }
  },
  // The layers' schedule (layerSchedule.js): the links whose turn has come, by ix_layer_links_due.
  { resource: layerLinkResource, searchSchema: { due: hasCome("nextSyncAt"), leaseFree: leaseFree("leaseUntil"), turnForwardable: turnForwardable("nextSyncAt") } },
  // The homes the layers' schedule looks for links in (layerSchedule.js `adoptDue`): those whose look has come.
  { resource: layerHomeResource, searchSchema: { due: hasCome("nextLookAt") } },
  // An app's send counts by day (appSending.js): those past their days, removed, and a send's several kinds (whats)
  // locked together.
  {
    resource: appSendCountResource,
    searchSchema: {
      dayBefore: { type: "date", actualField: "day", filterOperator: "<" },
      whats: { type: "array", items: { type: "string" }, actualField: "what", filterOperator: "in" }
    }
  },
  // The sequence fields' counters (sequences.js, D-334): a table's several, locked together.
  {
    resource: appSequenceResource,
    searchSchema: { fieldIds: { type: "array", items: { type: "string" }, actualField: "fieldId", filterOperator: "in" } }
  },
  // The date fields' reminders (reminders.js, D-334): a write's records' rows, the unsent ones whose time has come (by
  // ix_app_reminders_due), and those whose moment is long past, pruned (ix_app_reminders_at).
  {
    resource: appReminderResource,
    searchSchema: {
      recordIds: { type: "array", items: { type: "string" }, actualField: "recordId", filterOperator: "in" },
      due: {
        type: "boolean",
        applyFilter(query, due, { column }) {
          if (due) query.whereNull(column("sentAt")).whereRaw("?? <= now()", [column("dueAt")]);
        }
      },
      atBefore: { type: "dateTime", actualField: "at", filterOperator: "<" }
    }
  },
  // The web addresses a home lets its scripts reach, looked up by origin (webAccess.js), and walked by id by the account's
  // re-seal upkeep (webAccessColumn).
  { resource: appWebAccessResource, searchSchema: { ...SEALED_COLUMN_SEARCH, origin: { type: "string", actualField: "origin", filterOperator: "=" } } }
]);

/**
 * The apps tables' owns entries: each table resource, or its platform entry above.
 * @param {ReadonlyArray<import("@jskit-ai/resource-core/shared/tableResource").TableResource>} resources
 */
export function withPlatformSearch(resources) {
  const entries = new Map(PLATFORM_OWNS.map((entry) => [entry.resource, entry]));
  return Object.freeze(resources.map((resource) => entries.get(resource) ?? resource));
}
