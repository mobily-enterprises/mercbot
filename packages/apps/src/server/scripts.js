import { isDeepStrictEqual } from "node:util";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { workGate } from "@local/account/work-check";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { isCalculated } from "../shared/calculated.js";
import { TOTALS_GROUPS } from "../shared/index.js";
import { ScriptError, runFunction } from "../shared/sandbox.js";
import { orderStops } from "../shared/route.js";
import { LIMITS, MANY_CALLS, createScriptChecks, hostFor, listSize, scriptRecord, titlesAsked, totalsPaging, whereFor } from "./scriptChecks.js";
import { createGroupedQuery, createRunTool, readOnlyRefusal } from "./scriptTools.js";
import { createScriptAi } from "./scriptAi.js";
import { createScriptComputer } from "./scriptComputer.js";
import { asDrafted, publisherOf, savedByOf, saverOf, scriptOf } from "./scriptDrafts.js";
import { isTestCopy } from "./practice.js";
import { createScriptRename } from "./scriptRename.js";
import { remembered } from "./operationMemo.js";
import { createScriptDocs } from "./scriptDocs.js";
import { createAppSending } from "./appSending.js";
import { createScriptConnected } from "./scriptConnected.js";
import { createScriptPeople } from "./scriptPeople.js";
import { createHomeZone } from "./homeZone.js";
import { createScriptPool } from "./scriptPool.js";
import { nextSlot, nextSlotOf, zonedSettings } from "./scriptSchedule.js";
import { GateError } from "./validate.js";
import { createWebAccess } from "./webAccess.js";
import { createAppWebhooks } from "./appWebhooks.js";
import { LAYERS, createScriptLayers } from "./scriptLayers.js";
import { inOneTransaction } from "./layerAccess.js";
import { createLayerSchedule } from "./layerSchedule.js";
import { hostFailure, refused } from "./hostRefusal.js";
import { actingPerson } from "./tableGuard.js";
import { reachOf } from "./jobReach.js";

/** The homes a runner made on its own (a test's) knows: none, so no owner; the server's (appsRuntime.js) is given JSKIT's. */
const NO_OWNERS = Object.freeze({ findById: async () => null });

// Scripts (D-35, owner 2026-10-29: "make it powerful"). The Builder writes them with tests; people
// read them. Five kinds: `action` (a button runs it), `source` (data for a screen), `rule` (runs
// before a table's records are saved), `function` (called by name in the app's formulas) and `job`
// (on a timetable, or when a table's records change). They run sealed off in QuickJS; everything
// they read or write goes through the data gate, audited as the script.
const RUNS_KEPT = 200;
// The coding loop's rounds the Logic tab shows of each script, newest first.
const ROUNDS_SHOWN = 5;
/** A timetable job whose slot has come, of a live app, switched on: the soonest, one at a time. */
const DUE_TIMETABLE = Object.freeze({ filters: { kind: "job", enabled: true, due: true, appLive: true }, sort: ["nextRunAt"], take: 1 });
// What a claimed job's run reads of its script, with the home it runs in.
const SCRIPT_FIELDS = [
  "id",
  "workspaceId",
  "appId",
  "key",
  "kind",
  "summary",
  "code",
  "settings",
  "enabled",
  "version",
  "nextRunAt",
  "cursor",
  "runsAsUserId"
];
// Run rows written per statement: 7 values each, well under PostgreSQL's 65,535 parameters.
const RUNS_PER_INSERT = 1000;
// Old runs and rounds one delete takes, so a sweep after a long while holds no lock for long.
const DELETE_BATCH = 1000;
// A script's coding-loop rounds kept (its Logic tab shows the newest 5), and the batches of runs or rounds one sweep deletes.
const ROUNDS_KEPT = 50;
const PRUNE_BATCHES = 50;
// The kinds of script whose run changes records all or nothing, in one transaction (D-140): rules only read.
const WHOLE_RUNS = new Set(["action", "job", "source"]);
// The scripts that run as whoever uses them (a screen's, a button's, a rule's) and so reach a private table only as far as
// whoever made them live may too (D-138, amended 2026-12-23); a job runs as its own person (D-136), a function reads nothing.
const AUTHORED = new Set(["action", "source", "rule"]);

/** Each script's runs past its newest RUNS_KEPT, in every home, read and deleted DELETE_BATCH at a time. */
async function pruneRuns(repository, appScriptRuns, options) {
  for (let batch = 0; batch < PRUNE_BATCHES; batch += 1) {
    const runs = await repository.runsPastNewest(RUNS_KEPT, DELETE_BATCH, options);
    if (runs.length) await appScriptRuns.deleteWhere({ id: runs }, options);
    if (runs.length < DELETE_BATCH) return;
  }
}

/** Each script's coding-loop rounds past its newest ROUNDS_KEPT, in every home, deleted DELETE_BATCH at a time. */
async function pruneRounds(repository, appScriptRounds, options) {
  for (let batch = 0; batch < PRUNE_BATCHES; batch += 1) {
    const rounds = await repository.roundsPastNewest(ROUNDS_KEPT, DELETE_BATCH, options);
    if (rounds.length) await appScriptRounds.deleteWhere({ id: rounds }, options);
    if (rounds.length < DELETE_BATCH) return;
  }
}

// JavaScript's own faults: a script that stops on one has a mistake in it, for its Builder to fix (the run's error, in
// the Logic tab), rather than words a person can act on.
const FAULT = /^(?:TypeError|ReferenceError|SyntaxError|RangeError|InternalError|EvalError|URIError|AggregateError):/u;

/**
 * What a person reads of a script's failure (`error`, its run's): a fault says the script stopped and who can switch it
 * off; anything else is the script's own words, or the platform's ("at most 50 record calls per run"), without the
 * "Error: " a thrown Error carries, after `lead`.
 * @param {string} summary the script's
 * @param {string} error
 * @param {string} lead
 */
function failureSentence(summary, error, lead) {
  const text = String(error ?? "");
  if (FAULT.test(text)) return `“${summary}” has a fault and stopped; nothing changed. An owner or admin can switch it off in the Logic tab.`;
  return `${lead}${text.replace(/^Error: /u, "")}`;
}

/** A rule's refusal: its own words, or, refusing with none (`refuse: true`), its summary's. */
const refusalWords = (row, refuse) => (typeof refuse === "string" ? refuse : `“${row.summary}” refused this save.`).slice(0, 500);

/**
 * A button's, a job's or a screen's data script's run in one transaction (D-140), which its reads see and its queued AI
 * work joins (ctx.txOptions): a run that fails leaves none of its record changes (web calls and connected apps' changes
 * aren't records, and stay).
 */
async function wholeRun(gate, ctx, start) {
  return gate.withTransaction(ctx, async (txOptions) => {
    ctx.txOptions = txOptions;
    try {
      return await start();
    } finally {
      delete ctx.txOptions;
    }
  });
}

/**
 * What a run's ctx takes from what started it (`reach`, execute): a visitor's access (D-66), a draft preview's practice
 * copy (D-71), a bot's call of a tool that only reads, so nothing it calls may change anything (D-164), and a bot's run
 * in a chat (an app's tool, a tryout, a view's query, a rule on its save), which reaches only the private tables
 * everyone who can open the chat may read (D-112, tableGuard.js).
 */
const reachedBy = (reach) => ({
  ...(reach?.visitor ? { visitor: reach.visitor, access: reach.access } : {}),
  ...(reach?.practice ? { practice: reach.practice } : {}),
  ...(reach?.readOnly ? { readOnly: true } : {}),
  ...(reach?.chatReaders ? { chatReaders: reach.chatReaders } : {}),
  ...(reach?.memo ? { memo: reach.memo } : {})
});

/**
 * A rule's reach from the save it's on: a save in a transaction (a script's run, a template update's tests) runs its
 * rules in it, reading what it wrote; a bot's in a chat, as the chat may (D-112).
 */
const ruleReach = (ctx) => (ctx.practice || ctx.txOptions || ctx.chatReaders || ctx.memo
  ? { practice: ctx.practice, joins: Boolean(ctx.txOptions), chatReaders: ctx.chatReaders, memo: ctx.memo }
  : null);

/**
 * Who acted, as a rule sees them (D-140, amended 2026-12-23): `whoActed`'s, with `for`, the person the change is made for
 * ({ id, name, role }): the person themselves, the one a bot helps, a button's or a job's person; null for a visitor's,
 * or a job whose person left the home. Read once a ctx, however many records an import saves.
 * @param {(actor: object, options: object) => Promise<object>} whoActed
 */
function ruleActorOf(whoActed) {
  const ruleActors = new WeakMap();
  const read = async (ctx) => {
    const actor = await whoActed({ type: "person", ...ctx.actor }, ctx.options);
    if (actor.type === "person") return { ...actor, for: { id: actor.id, name: actor.name, role: actor.role } };
    const person = actingPerson(ctx);
    const found = person ? await whoActed({ type: "person", id: person, name: "" }, ctx.options) : null;
    return { ...actor, for: found?.role ? { id: found.id, name: found.name, role: found.role } : null };
  };
  return (ctx) => {
    if (!ruleActors.has(ctx)) ruleActors.set(ctx, read(ctx));
    return ruleActors.get(ctx);
  };
}

/**
 * A removed app's jobs start again as it's brought back (D-149), from then on: each timetable's next slot from now, and
 * each watch from the change horizon, so neither catches up on what it missed. In the caller's transaction. A job on
 * the home's time zone is in its zone (D-308), read from `homeZone`.
 * @param {string} appId
 * @param {object} txOptions
 */
export const jobsRestarter = (appScripts, homeZone) => async function startAgain(appId, txOptions) {
  const filters = { appId: String(appId), kind: "job", draft: false };
  const jobs = await appScripts.queryAll({ filters, fields: ["settings"] }, passedOn(txOptions));
  const horizon = jobs.some((job) => job.settings?.watch) ? await appScripts.changeHorizon(txOptions) : null;
  // readable-check: allow per-row-query - every row: each job its own next slot, and an app has a handful of jobs
  for (const job of jobs) {
    const changes = job.settings?.watch
      ? { cursor: horizon }
      : job.settings?.every ? { nextRunAt: (await nextSlotOf(job.settings, () => homeZone.zoneOf(txOptions))).toISOString() } : null;
    if (changes) await appScripts.patch(String(job.id), changes, { ...passedOn(txOptions), returning: "none" });
  }
};

/** A rule's or watching job's table by name (as the Builder writes it), with its label for people. */
const withTableNames = (settings, tables) => {
  const named = (id) => {
    const table = tables.find((entry) => entry.id === id);
    return { table: table?.key ?? id, tableLabel: table?.label ?? id };
  };
  if (settings.table) return { ...settings, ...named(settings.table) };
  if (settings.watch?.table) return { ...settings, watch: { ...settings.watch, ...named(settings.watch.table) } };
  return settings;
};
/** A script as the Logic tab and the Builder read it. */
const show = (row, tables = []) => ({
  id: row.id,
  key: row.key,
  kind: row.kind,
  summary: row.summary,
  code: row.code,
  tests: row.tests,
  settings: withTableNames(row.settings, tables),
  enabled: row.enabled,
  version: row.version,
  nextRunAt: row.nextRunAt,
  updatedAt: row.updatedAt,
  createdBy: row.createdBy,
  // In the app's draft (D-139): changed or new there and not live yet, or taken away there.
  ...(row.draft ? { draft: row.removed ? "removed" : "changed" } : {})
});
/**
 * An app's live scripts alone, in key order, as the Logic tab shows them on the home's `tables`: none of its draft's
 * changes, which aren't what people use yet (an app proposed to BotApps, D-300). One read, however many it has.
 * @param {object} appScripts the app scripts' handle
 * @param {string} appId
 * @param {ReadonlyArray<object>} tables
 * @param {object} options
 */
export async function liveScripts(appScripts, appId, tables, options) {
  const rows = await appScripts.queryAll({ filters: { appId, draft: false }, sort: ["key"] }, passedOn(options));
  return rows.map((row) => show(row, tables));
}
// What BotApp Center's Scripts tab and the home's recurring tasks read of a script and of its app (scripts.overview): never
// its code and tests, which only the Logic tab shows.
const LISTED_FIELDS = Object.freeze(["appId", "key", "kind", "summary", "settings", "enabled", "nextRunAt"]);
const APP_LOOK = Object.freeze(["slug", "name", "icon", "color", "picture"]);
/** A script as the Scripts tab lists it: with its app and its look for the tab's headings (D-202), and its last run. */
const listed = (row, { slug, name, icon, color, picture }, run, tables) => ({
  id: row.id,
  key: row.key,
  kind: row.kind,
  summary: row.summary,
  settings: withTableNames(row.settings, tables),
  enabled: row.enabled,
  // Read by name, the time comes as the database has it (microseconds): answered as an ISO time, as the Logic tab's is.
  nextRunAt: row.nextRunAt ? new Date(row.nextRunAt).toISOString() : null,
  app: { slug, name, icon, color, picture },
  lastRun: run ? { at: run.startedAt, ok: run.ok, error: run.error } : null
});

/**
 * One run's web calls (`web.fetch`), at most `limits.web` of them: a run on a draft's practice copy only pretends to send
 * what could change something, and notes it for the call (D-71).
 */
function webCallsFor(web, ctx, limits) {
  let calls = 0;
  return async (args) => {
    if ((calls += 1) > limits.web) throw refused(`at most ${limits.web} web calls per run`);
    const answer = await web.fetch(args[0], args[1] || {}, ctx.options, { simulate: Boolean(ctx.practice) });
    if (ctx.practice && answer.simulated) {
      ctx.practice.simulated.push({ web: { method: String(args[1]?.method || "GET").toUpperCase(), url: String(args[0]) }, script: ctx.via.script });
    }
    return answer;
  };
}

/**
 * The host groups whose calls take what a script hands them out of the home (sendingOut): the web, the bots' providers,
 * and the home's connected accounts, directly or through the mail interface and the calendar and contacts layers, which
 * write to Google and Outlook. A program reaching the internet is asked in scriptComputer.js, which knows the app's
 * setting; webhooks only open addresses for others to call, sending nothing.
 */
const OUTSIDE = Object.freeze({
  web: "use web.fetch",
  ai: "use ai",
  mail: "use mail",
  connected: "use connected apps",
  calendars: "use calendars",
  addressBooks: "use address books"
});

/**
 * What a host call would do that sends what a run read out of the home or to someone else, as "use web.fetch", or null:
 * the outside's groups, a notice or an email, and a chat message to anyone but the run's person. A member's script that
 * read a personal table may do none of them in that run (D-145, amended 2026-12-23, tableGuard.js refuseSendingOut).
 */
function sendingOut(ctx, group, name, args) {
  if (Object.hasOwn(OUTSIDE, group)) return OUTSIDE[group];
  const person = actingPerson(ctx);
  const others = (to) => [to].flat().some((id) => !person || String(id ?? "") !== person);
  if (group === "chat") return others(args[0]) ? "tell anyone but the person using it" : null;
  if (group === "notify") return name === "email" ? "send email" : others(args[0]?.to) ? "notify anyone but the person using it" : null;
  return null;
}

/** QuickJS, made once, the first time a script is checked or run. */
function quickjsOnce() {
  let quickjs = null;
  return async () => (quickjs ||= await newQuickJSWASMModuleFromVariant(variant));
}

/**
 * One of a run's record calls, a walking order or a layers' nudge (`cost` calls; `spent`, the run's count and limits):
 * each counts toward its `limits.data`, none is free (D-140); past it, refused.
 */
const counted = (spent, cost) => {
  if ((spent.data += cost) > spent.limits.data) throw refused(`at most ${spent.limits.data} record calls per run`);
  return true;
};
// A script's call making or putting away many records (manyRecords.js) counts each of them, as that many calls would.
const callCost = (name, args) => (MANY_CALLS.has(name) && Array.isArray(args[1]) ? Math.max(args[1].length, 1) : 1);
/**
 * A script's records.totals of `table` through the gate, in the run's `ctx`, its call already counted in `spent` (D-164,
 * amended 2026-12-12): with `page`, that page's groups as { totals, capped, next }; with `all`, every group, read in one
 * go up to the pages the run's record calls left allow (this call is the first), each further TOTALS_GROUPS groups one
 * more call, and more than they allow refused as any record call past them is; a script saved before calls said all or
 * page (scriptChecks.js TOTALS_UNSAID), the 100 largest as a list.
 */
async function totalsCall(gate, ctx, spent, table, options) {
  const id = (fieldKey) => table.fields.find((field) => !field.obsolete && field.key === fieldKey)?.id;
  if (!id(options.groupBy)) throw refused(`${table.label} has no field "${options.groupBy}" to group by.`);
  const measureKey = options.sum || options.avg;
  if (measureKey && !id(measureKey)) throw refused(`${table.label} has no field "${measureKey}".`);
  const { all, page } = totalsPaging(options);
  const asked = {
    where: whereFor(table, options.where, options.params),
    groupBy: id(options.groupBy),
    measure: options.sum ? "sum" : options.avg ? "avg" : "count",
    field: measureKey ? id(measureKey) : null
  };
  if (page) {
    const { totals, capped } = await gate.totalsListed(ctx, table.id, { ...asked, page });
    return { totals, capped, next: capped ? page + 1 : null };
  }
  if (!all) return gate.totals(ctx, table.id, asked);
  const { totals, capped } = await gate.totalsListed(ctx, table.id, { ...asked, page: 1, pages: spent.limits.data - spent.data + 1 });
  counted(spent, Math.max(Math.ceil(totals.length / TOTALS_GROUPS), 1) - 1 + (capped ? 1 : 0));
  return totals;
}

/**
 * A script's records.createMany, records.updateMany or records.markObsoleteMany through the gate, in the run's `ctx`,
 * answered as its records.
 */
const manyCall = (gate, ctx, table, name, list) => (name === "markObsoleteMany"
  ? gate.markObsoleteMany(ctx, table.id, Array.isArray(list) ? list.map(String) : list)
  : gate[name](ctx, table.id, list).then((records) => records.map((record) => scriptRecord(table, record))));

/**
 * A script checked as save() checks it before saving (scripts.js save): well formed and passing every test of its own,
 * answering `{ answer, key, content }` with its content to save, or only `{ answer }` with why it can't be.
 * @param {{ checkScript: Function, runTests: Function }} checks
 * @param {object} input the script as given
 * @param {object[]} tables the home's
 * @param {{ createdBy: object, runsAsUserId: string | null, has?: object | null, fromTemplate?: boolean }} by who saves it,
 *   whose job it runs as, the script the draft has already under its key (draftedByKey): when it holds this one exactly,
 *   it's kept, not tested, and whether a template's install saves it
 */
async function checkedToSave({ checkScript, runTests }, input, tables, { createdBy, runsAsUserId, has = null, fromTemplate = false }) {
  // A script the Builder writes holds to the refusals of what it improvised before its part (D-334); a template's keeps its own.
  const { errors, settings } = checkScript(input, tables, { refuseBodges: !fromTemplate });
  if (errors.length) return { answer: { errors, results: [] } };
  const content = {
    kind: input.kind,
    summary: String(input.summary).trim().slice(0, 300),
    code: input.code,
    tests: input.tests,
    settings,
    enabled: true,
    createdBy,
    runsAsUserId
  };
  // The script the draft has already, exactly (`has`): it passed its tests when it was saved, so it is kept as it is.
  if (has && sameContent(has, content)) return { answer: { errors: [], results: [], unchanged: true, script: show(has, tables) } };
  const results = await runTests(input, tables);
  const failed = results.filter((result) => !result.passed).length;
  if (failed) return { answer: { errors: [{ path: "tests", message: `${failed} of ${results.length} tests failed; nothing was saved.` }], results } };
  return { answer: { errors: [], results }, key: input.key, content };
}

// What makes two scripts the same script: everything saving one writes, apart from who saved it.
const SAME = ["kind", "summary", "code", "tests", "settings", "enabled", "runsAsUserId"];
const stored = (value) => JSON.parse(JSON.stringify(value ?? null));
/** Whether a saved script's row holds `content` already (as stored: a JSON column keeps no undefined, nor key order). */
const sameContent = (row, content) => SAME.every((key) => isDeepStrictEqual(stored(row[key]), stored(content[key])));

/**
 * An app's scripts as its draft has them (asDrafted), by key: a template's script its draft has already, exactly as the
 * template has it, is kept as it is, not tested nor saved again (a template's update saves only the scripts it changed).
 */
const draftedByKey = async (appScripts, appId, options) =>
  new Map(asDrafted(await appScripts.queryAll({ filters: { appId } }, passedOn(options))).map((row) => [row.key, row]));

/**
 * A home's scripts: rules on saving, buttons' and screens' scripts, formula functions and
 * timetabled or watching jobs, each run in the script pool (see above). Every method takes the
 * call's options last; the jobs run in each home's system context.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the apps
 *   feature's handles
 * @param {import("./types.js").AppsRepository} dependencies.repository
 * @param {import("@jskit-ai/resource-runtime/server/types").SystemContext} dependencies.systemContext AppsFeature's
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {import("./types.js").DataGate} dependencies.gate
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("./types.js").ScriptPool} [dependencies.pool]
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values, which seal the addresses' secret headers (webAccess.js)
 * @param {import("./types.js").WebAccess} [dependencies.web] The addresses scripts may call (tests pass their own).
 * @param {{ findBot: Function, liveMainBot: Function, botNamed: Function, homeBotFaces: Function }} [dependencies.directory]
 *   the bots' directory (records.directory): the app's bot (appBots.js appBotOf), and the bots a script's `ai` names
 * @param {() => ({ available: () => boolean, run: Function } | null)} dependencies.computer the files feature's programs
 *   for `computer.run` (D-146), read at call time (null before it plugs in: refused as on a server without a sandbox)
 * @param {ReturnType<typeof createHomeZone>} [dependencies.homeZone] the home's time zone, which a script's `today()` is
 *   in (the apps runtime's own, so a change counts at once; a test's hand-made scripts get one of their own)
 * @param {import("@local/account/work-check").WorkCheck | null} [dependencies.workCheck] a copy's check of the work a
 *   home's apps start by themselves (`mercbot.work-check`, D-338), asked before each due job runs; none runs every one
 */
export function createScripts({
  resources,
  repository,
  systemContext,
  registry,
  gate,
  apps,
  env,
  connected,
  directory,
  roleOf,
  sealed,
  pool = createScriptPool(),
  web = createWebAccess({ resources, env, sealed }),
  computer,
  homeZone = createHomeZone({ resources }),
  webhooks = createAppWebhooks({ resources, systemContext, gate, env }),
  layerSchedule = createLayerSchedule({ resources, gate, registry, connected, systemContext, webhooks, homes: NO_OWNERS, homeZone }),
  workCheck = null
}) {
  const { apps: appRows, appVersions, appScripts, appScriptRuns, appScriptRounds, auditEvents } = resources;
  const connectedApps = createScriptConnected({ resources, systemContext, connected });
  const layers = createScriptLayers({ connectedApps, webhooks, schedule: layerSchedule, homeZone });
  const { whoActed, personOfRun } = createScriptPeople({ roleOf });
  const aiWork = createScriptAi({ resources, systemContext, registry, directory });
  const documents = createScriptDocs({ gate, homeZone });
  const programs = createScriptComputer({ resources, gate, directory, computer });
  const sending = createAppSending({ resources, connected, directory, homeZone });
  // The person a job saved or switched on runs as for connected apps (D-136): the call's, never anything sent.
  const personOf = (options) => resolveAuditActorId(options?.context) ?? null;
  const ready = quickjsOnce();
  const { checkScript, runTests } = createScriptChecks({ pool, ready });
  // An app's functions as its bot's tools, and scripts' grouped query, how often included (D-164, scriptTools.js).
  const groupedQueryFor = createGroupedQuery({ apps, appScripts, registry, gate });
  const runTool = createRunTool({ apps, appScripts, runRow });
  const audit = (entry, txOptions) => auditEvents.create(entry, { ...txOptions, returning: "none" });
  const mayWork = workGate(workCheck);

  /** Checks and tests a script without saving it (the coding loop's rounds). */
  async function test(input, options) {
    const tables = await registry.loadTables(options);
    const { errors } = checkScript(input, tables, { refuseBodges: true });
    return { errors, results: errors.length ? [] : await runTests(input, tables) };
  }

  /** Saves a script only when it's well formed and every test passes, to the app's draft (D-139). Audited; version + 1. */
  async function save(actor, appSlug, input, options, { fromTemplate = false } = {}) {
    return (await saveAll(actor, appSlug, [input], options, { fromTemplate }))[0];
  }

  /**
   * Scripts saved as save() saves each (a template's install saves its scripts so): each one well formed and passing
   * every test of its own is saved, the others answer why not. The app, its home's tables and its draft are read once
   * for them all, their tests run side by side, and they are saved in one transaction. Answers save()'s answer for
   * each, in order (draftedByKey's kept ones `unchanged`).
   */
  async function saveAll(actor, appSlug, inputs, options, { fromTemplate = false } = {}) {
    const app = await apps.find(appSlug, options);
    apps.notAView(app, "have scripts");
    const tables = await registry.loadTables(options);
    const drafted = fromTemplate ? await draftedByKey(appScripts, app.id, options) : new Map();
    // Checked side by side: their tests share the pool, which runs as many as it has workers and queues the rest (D-35,
    // amended 2026-12-18).
    const checked = await Promise.all(inputs.map((input) => checkedToSave({ checkScript, runTests }, input, tables, {
      // Who saved it, or whom a Builder saved it for: a draft's preview runs it as far as they may (D-138, amended 2026-12-23).
      createdBy: { ...actor, savedBy: saverOf(actor, personOf(options), fromTemplate) },
      runsAsUserId: input.kind === "job" ? personOf(options) : null, has: drafted.get(String(input?.key)), fromTemplate
    })));
    const answers = checked.map(({ answer }) => answer);
    const saving = checked.filter(({ content }) => content);
    if (!saving.length) return answers;
    const rows = await appScripts.withTransaction(options, async (txOptions) => {
      // The home first, as its delete takes it, before the fork or the draft locks the app (D-130's holdHome).
      await apps.holdHome(txOptions);
      // A script not from the app's template makes it a fork (D-141).
      if (!fromTemplate) await apps.fork(app, txOptions);
      const saved = await apps.scriptDrafts.saveAll(actor, app.id, saving.map(({ key, content }) => ({ key, content })), txOptions);
      await auditEvents.createMany(saved.map((row) => ({
        actor,
        via: { kind: "app", appId: app.id },
        action: "script",
        changes: { script: { key: row.key, kind: row.kind, version: row.version, summary: row.summary, draft: true } }
      })), { ...txOptions, returning: "none" });
      return saved;
    });
    saving.forEach(({ answer }, index) => {
      answer.script = show(rows[index], tables);
    });
    return answers;
  }

  /** A script taken away in the draft (D-139; a live one goes when published): a fork unless its template took it (D-141). */
  async function remove(actor, appSlug, key, options, { fromTemplate = false } = {}) {
    const app = await apps.find(appSlug, options);
    await scriptOf(appScripts, app, key, options);
    await appScripts.withTransaction(options, async (txOptions) => {
      // The home first, as its delete takes it, before the fork or the draft locks the app (D-130's holdHome).
      await apps.holdHome(txOptions);
      if (!fromTemplate) await apps.fork(app, txOptions);
      await apps.scriptDrafts.remove(actor, app.id, String(key), txOptions);
      await audit({ actor, via: { kind: "app", appId: app.id }, action: "script", changes: { script: { key, removed: true, draft: true } } }, txOptions);
    });
    return { removed: key };
  }

  /** Owners and admins can switch a script off (a misbehaving rule stops blocking saves) and on. */
  async function setEnabled(actor, appSlug, key, enabled, options) {
    const app = await apps.find(appSlug, options);
    // Switching is the live script's (a job stops or starts now); a script only in the draft keeps it for publishing.
    const filters = { appId: app.id, key: String(key), draft: false };
    const [live] = await appScripts.queryAll({ filters, take: 1 }, passedOn(options));
    const row = live ?? (await scriptOf(appScripts, app, key, options));
    await appScripts.withTransaction(options, async (txOptions) => {
      // The home before the script's row, as its delete takes them: its audit row names the home (D-130's holdHome).
      await apps.holdHome(txOptions);
      await appScripts.patch(row.id, {
        enabled,
        ...(row.kind === "job" && enabled ? { runsAsUserId: personOf(options) } : {}),
        ...(!row.draft && row.kind === "job" && row.settings.every && enabled ? { nextRunAt: (await nextSlotOf(row.settings, () => homeZone.zoneOf(txOptions))).toISOString() } : {}),
        // A watching job switched on starts again at the snapshot horizon.
        ...(!row.draft && row.kind === "job" && row.settings.watch && enabled ? { cursor: await appScripts.changeHorizon(txOptions) } : {})
      }, { ...txOptions, returning: "none" });
      await audit({ actor, via: { kind: "app", appId: app.id }, action: "script", changes: { script: { key, enabled } } }, txOptions);
    });
    return { key, enabled };
  }

  /**
   * What the Builder may have an app's scripts call in connected apps (D-136): the apps its owners and admins allowed
   * ("ai" among them for bots and pictures), and those connected for the call's person with each action's inputs.
   */
  async function connectedGuide(appSlug, options) {
    const app = await apps.find(appSlug, options);
    const allowed = app.connectedAccess || [];
    return { allowed, guide: allowed.some((id) => id !== "ai") ? await connected().guide(options, allowed) : "" };
  }

  /**
   * Someone left the home (the bots' homeChanged): the jobs that ran as them have no person for connected apps any more,
   * until someone in the home switches each off and on again (D-136). One write, by the index on runs_as_user_id.
   */
  async function forgetPerson(userId, options) {
    await appScripts.patchWhere({ runsAsUserId: String(userId) }, { runsAsUserId: null }, { ...passedOn(options), returning: "count" });
  }

  /** The app's scripts with their recent runs and coding-loop rounds (the Logic tab). */
  async function list(appSlug, { runs = 20 } = {}, options) {
    const app = await apps.find(appSlug, options);
    const tables = await registry.loadTables(options);
    const all = await appScripts.queryAll({ filters: { appId: app.id }, sort: ["key"] }, passedOn(options));
    // One a key: the draft's (changed, new or taken away) over the live one, whose runs it shows (D-139).
    const rows = [...Map.groupBy(all, (row) => row.key).values()].map((pair) => pair.find((row) => row.draft) || pair[0]);
    const liveId = new Map(all.filter((row) => !row.draft).map((row) => [row.key, row.id]));
    // Each script's latest runs in one query, however many scripts: one index range each (script_id, id).
    const recent = await repository.latestRuns([...liveId.values()], Math.max(Math.trunc(Number(runs)) || 0, 0), passedOn(options));
    const runsOf = Map.groupBy(recent, (run) => run.scriptId);
    const scripts = rows.map((row) => ({
      ...show(row, tables),
      live: liveId.has(row.key),
      runs: (runsOf.get(liveId.get(row.key)) || []).map((run) => ({
        at: run.startedAt,
        ok: run.ok,
        ms: run.ms,
        calls: run.calls,
        error: run.error,
        log: run.log,
        via: run.via
      }))
    }));
    // Each script's newest coding-loop rounds, in one statement however many rounds the app had (appsRepository latestRounds).
    const latest = await repository.latestRounds(app.id, rows.map((row) => row.key), ROUNDS_SHOWN, passedOn(options));
    const roundsOf = Map.groupBy(latest, (round) => round.scriptKey);
    return {
      scripts: scripts.map((script) => ({
        ...script,
        rounds: (roundsOf.get(script.key) || []).map((round) => ({
          round: round.round,
          passed: round.passed,
          failed: round.failed,
          failures: round.failures,
          at: round.createdAt
        }))
      })),
      // The bots' and pictures' work its scripts queued (D-136).
      aiWork: await aiWork.listFor(app.id, options)
    };
  }

  /**
   * Every script of the home's apps but removed ones (D-149), or only those of one `kind` (the home's recurring tasks read
   * its jobs, D-132), for the Apps home's Scripts tab, in its apps' name order.
   * @param {{ kind?: string | null }} where
   */
  async function overview({ kind = null } = {}, options) {
    // Only the scripts of apps still in the home (appLive): a removed app's scripts and their runs are never read.
    const filters = { draft: false, appLive: true, ...(kind ? { kind } : {}) };
    const rows = await appScripts.queryAll({ filters, sort: ["key"], fields: LISTED_FIELDS }, passedOn(options));
    const appIds = [...new Set(rows.map((row) => row.appId))];
    const owners = appIds.length ? await appRows.queryAll({ filters: { id: appIds }, sort: ["name"], fields: APP_LOOK }, passedOn(options)) : [];
    const order = new Map(owners.map((app, index) => [app.id, index]));
    const ownerOf = new Map(owners.map((app) => [app.id, app]));
    const last = await repository.latestRuns(rows.map((row) => row.id), 1, passedOn(options));
    const lastOf = new Map(last.map((run) => [run.scriptId, run]));
    const tables = await registry.loadTables(options);
    return rows
      .sort((a, b) => order.get(a.appId) - order.get(b.appId))
      .map((row) => listed(row, ownerOf.get(row.appId), lastOf.get(row.id), tables));
  }

  /** The coding loop's rounds, shown in the Logic tab. */
  async function recordRound(appId, key, round, { passed, failed, failures }, options) {
    await appScriptRounds.create(
      { appId, scriptKey: key, round, passed, failed, failures: failures || [] },
      { ...passedOn(options), returning: "none" }
    );
  }

  // ---- Running ----

  /**
   * Who made a script live (scriptDrafts.js publisherOf): a person's id, or "home". One made live before that was kept:
   * its app's live version's publisher, the home for a ready-made app as its template has it; nobody (null) when neither
   * can be told.
   */
  async function publishedByOf(row, options) {
    const stamped = row.createdBy?.publishedBy;
    if (stamped) return String(stamped);
    const fields = ["templateKey", "forkedAt", "liveVersionId"];
    const app = await appRows.get(String(row.appId), { fields }, passedOn(options)).catch(() => null);
    if (!app) return null;
    if (app.templateKey && !app.forkedAt) return "home";
    const version = app.liveVersionId ? await appVersions.get(String(app.liveVersionId), { fields: ["createdBy"] }, passedOn(options)).catch(() => null) : null;
    return version?.createdBy ? publisherOf(version.createdBy, app) : null;
  }

  /**
   * A screen's, a button's or a rule's run's author (tableGuard.js ctx.author), asked only when it reaches a private
   * table: who made it live, or for a draft's script in its preview who last saved it (`saved`), `{ person, role, saved }`
   * (role in the home now, null once they left), or null for the home's own.
   */
  const authorOf = (row, options) => async () => {
    // A draft's script, in its preview, is its last saver's (savedByOf): nobody published it yet.
    const saved = Boolean(row.draft);
    const by = saved ? savedByOf(row) : await publishedByOf(row, options);
    if (by === "home") return null;
    return { person: by, role: by && roleOf ? await roleOf(by, options) : null, saved };
  };

  /**
   * The host functions of a real run: the data gate as the script, and allowed web addresses. A run
   * on a draft's practice copy (`ctx.practice`, D-71) reads web addresses but only pretends to send
   * anything that could change something there, as a test copy does (D-69), and notes it for the call.
   */
  function realHost(ctx, limits, row) {
    const spent = { data: 0, limits };
    const webCall = webCallsFor(web, ctx, limits);
    const connectedCall = connectedApps.forRun(ctx, limits, row);
    const aiCall = aiWork.forRun(ctx, row);
    const docsCall = documents.forRun(ctx);
    const computerCall = programs.forRun(ctx, row);
    const tableFor = async (key) => (await gate.tableFor(String(key), ctx.options)).table;
    const groupedQuery = groupedQueryFor(ctx, row, tableFor);
    const webhookCall = webhooks.forRun(ctx, row, tableFor);
    // The home's layers (D-246, D-249): their record calls are the layer's (its locks let them through), apart, and a
    // page a sync reads is written in one transaction (`together`): the run's when it has one, else its own.
    const layerCtx = { ...ctx, layer: true };
    const hostWith = (data) => realHost(layerCtx, { ...limits, data }, row);
    const together = (work) => inOneTransaction(gate, layerCtx, work);
    const layerCall = layers.forRun({ ctx, limits, row, hostWith, personOfRun, together });
    const answer = async (group, name, args) => {
      const refusal = ctx.readOnly ? readOnlyRefusal(group, name, args) : null;
      if (refusal) throw refused(refusal);
      const out = sendingOut(ctx, group, name, args);
      if (out) await gate.refuseSendingOut(ctx, out);
      if (group === "route") return counted(spent, 1) && orderStops(args[0]);
      if (group === "connected") return connectedCall(name, args);
      if (group === "ai") return aiCall(name, args);
      if (group === "docs") return docsCall(name, args);
      if (group === "computer") return computerCall(name, args);
      if (group === "chat") return sending.tellFromRun(ctx, row.appId, args);
      if (group === "notify") return sending.fromRun(ctx, row.appId, name, args[0]);
      if (group === "people") return personOfRun(ctx, row);
      if (group === "webhooks") return webhookCall(name, args);
      if (LAYERS.includes(group)) return (group !== "layers" || counted(spent, 1)) && layerCall(group, name, args);
      if (group === "web") return webCall(args);
      counted(spent, callCost(name, args));
      if (name === "query") return groupedQuery(args[0]);
      const [key, ...rest] = args;
      const table = await tableFor(key);
      if (name === "list") {
        const options = rest[0] || {};
        const titles = titlesAsked(table, options);
        const sort = String(options.sort || "");
        const sortField = table.fields.find((field) => !field.obsolete && field.key === sort.replace(/^-/u, ""));
        if (isCalculated(sortField)) throw refused(`"${sortField.key}" is calculated, so records can't be sorted by it`);
        const size = listSize(options);
        const result = await gate.read(ctx, table.id, {
          where: whereFor(table, options.where, options.params),
          sort: sortField ? [{ field: sortField.id, desc: sort.startsWith("-") }] : [],
          page: { size, number: Number(options.page) || 1 }
        });
        return result.records.map((record) => scriptRecord(table, record, { titles }));
      }
      if (name === "get") {
        const titles = titlesAsked(table, rest[1] || {});
        return gate.get(ctx, table.id, String(rest[0])).then((record) => scriptRecord(table, record, { titles }), () => null);
      }
      if (name === "totals") return totalsCall(gate, ctx, spent, table, rest[0] || {});
      if (name === "create") return gate.create(ctx, table.id, rest[0] || {}).then((record) => scriptRecord(table, record));
      if (name === "update") {
        return gate.update(ctx, table.id, String(rest[0]), rest[1] || {}).then((record) => scriptRecord(table, record));
      }
      if (name === "markObsolete") return gate.markObsolete(ctx, table.id, String(rest[0])).then(() => ({ id: String(rest[0]), obsolete: true }));
      if (MANY_CALLS.has(name)) return manyCall(gate, ctx, table, name, rest[0]);
      throw refused(`records.${name} isn't available here`);
    };
    // Every group's refusals in their words, anything else one fixed sentence: never a raw error (hostRefusal.js).
    return (group, name, args) => answer(group, name, args).catch((error) => Promise.reject(hostFailure(group, name, error)));
  }
  // A layer's host as a screen's Calendars or Address books part asks it, as its member (layerParts.js).
  const layerFor = (group, ctx, row) => (name, args) => realHost(ctx, LIMITS.run, row)(group, name, args);

  /**
   * One real run, recorded in the script's runs. `via` says what started it. A run for a visitor's
   * page (`reach`: their `visitor` and `access`) reaches only what the app's visitor access lists
   * (D-66); rules on saving and jobs run as the home. A run in a draft's preview (`reach.practice`)
   * works on the draft's practice copy and isn't recorded (D-71). With `runs`, the run's row is added
   * to it for the caller to write with others (recordRuns) instead of being written at once. `options`
   * are the call's that started it (a member's, a visitor's or a job's home); the run's reads and writes, and its row,
   * are its own, outside any transaction the caller holds, but a rule's on a save in one (`reach.joins`, D-200).
   */
  async function execute(row, input, via, reach, runs, options, out = null) {
    const limits = row.kind === "rule" ? LIMITS.rule : row.kind === "job" ? LIMITS.job : LIMITS.run;
    const ctx = {
      // A button's changes in connected apps waiting for its person to confirm, or a bot's app_call's turn asking for them.
      ...(out ? { confirms: out.confirms, ...(out.asks ? { asks: out.asks } : {}) } : {}),
      // The caller's options, its transaction with them when it runs in one (a template update's tests): it sees and
      // writes what the caller did.
      options: passedOn(options),
      // Named by its key, never its description: a change it makes is said as its person's, through its app (auditReads.js).
      actor: { type: "script", id: row.id, name: row.key },
      via: { kind: "script", appId: row.appId, scriptId: row.id, script: row.key, trigger: via },
      ...reachedBy(reach),
      // Private tables as its person (D-138); personal tables, everyone's records, each new one naming whose (D-145): those
      // its code names, which only an owner or admin publishes (D-145, amended 2026-12-23; jobReach.js).
      ...(row.kind === "job" ? { person: row.runsAsUserId ?? null, everyone: reachOf(row) } : {}),
      // A screen's, a button's or a rule's: a private table only as far as whoever made it live may too, whoever runs it
      // (D-138, amended 2026-12-23). In a draft's preview, a draft script as far as whoever last saved it may; an app's
      // saved tests run on a copy of their own, which holds none of the home's records.
      ...(AUTHORED.has(row.kind) && !isTestCopy(reach?.practice) ? { author: authorOf(row, options) } : {})
    };
    const started = Date.now();
    // Its today() is the home's day, whatever started it: a screen, a button, a job or a bot's app_call (D-166, amended),
    // and homeDay() a date and time's day in the home's time zone.
    const today = await homeZone.today(ctx.options);
    const timeZone = await homeZone.zoneOf(ctx.options);
    const start = () => pool.run({
      code: row.code,
      input,
      today,
      timeZone,
      cpuMs: limits.cpuMs,
      memory: limits.memory,
      wallMs: limits.wallMs,
      host: hostFor(row.kind),
      call: realHost(ctx, limits, row)
    });
    const practiced = ctx.practice?.changes?.length ?? 0;
    let outcome;
    try {
      const result = WHOLE_RUNS.has(row.kind) || reach?.joins ? await wholeRun(gate, ctx, start) : await start();
      outcome = { ok: true, value: result.value, calls: result.calls, logs: result.logs };
    } catch (error) {
      if (ctx.practice?.changes) ctx.practice.changes.length = practiced;
      if (!(error instanceof ScriptError)) throw error;
      outcome = { ok: false, error: error.message, calls: error.calls || 0, logs: error.logs || [] };
    }
    const run = {
      scriptId: row.id,
      ms: Date.now() - started,
      calls: outcome.calls,
      ok: outcome.ok,
      error: outcome.error || null,
      log: outcome.logs.join("\n").slice(0, 4096) || null,
      via
    };
    if (ctx.practice) return outcome;
    if (runs) {
      runs.push(run);
    } else {
      await appScriptRuns.create(run, { ...ctx.options, returning: "none" });
    }
    return outcome;
  }

  /** Writes run rows collected by execute(), in their order, a statement per RUNS_PER_INSERT. */
  async function recordRuns(runs, options) {
    if (runs.length) await appScriptRuns.createMany(runs, { context: options.context, chunkSize: RUNS_PER_INSERT, returning: "none" });
  }

  /**
   * A script an app runs by name: a button's (`action`, its result becomes the button's effects) or
   * a screen query's (`source`: a list, totals as [{ label, value }], or one object). `reach`, for
   * a visitor's page, holds the run to their access, and for a draft's preview keeps it in the
   * practice copy, as execute() says.
   */
  async function runNamed(kind, appId, key, input, via, reach, options, out = null) {
    // A draft's preview runs the draft's script (D-139), over the live one; the live app, the live one alone, read so.
    const drafted = Boolean(reach?.practice);
    const filters = { appId, key: String(key), ...(drafted ? {} : { draft: false }) };
    const rows = await remembered(reach?.memo, `script:${appId}:${key}:${drafted}`, () => appScripts.queryAll({ filters }, passedOn(options)));
    const [row] = drafted ? asDrafted(rows) : rows;
    if (!row || row.kind !== kind) {
      throw new GateError(409, `This app has no ${kind} script "${key}".`, { code: "apps_script_kind_missing", params: { kind, key } });
    }
    return runRow(row, input, via, reach, options, out);
  }

  /** A script's run as runNamed's: refused when switched off, and its failure said as the caller's error. */
  async function runRow(row, input, via, reach, options, out = null) {
    if (!row.enabled) {
      throw new GateError(409, `“${row.summary}” is switched off: an owner or admin can switch it on in the app's Logic tab.`, {
        code: "apps_script_switched_off",
        params: { script: row.summary }
      });
    }
    const outcome = await execute(row, input, via, reach, null, options, out);
    if (!outcome.ok) {
      throw new GateError(422, failureSentence(row.summary, outcome.error, `Something went wrong in “${row.summary}”: `), {
        code: "apps_script_failed",
        params: { script: row.summary, reason: outcome.error }
      });
    }
    return outcome.value;
  }

  /**
   * Rules on saving: every enabled rule of the home for this table, in key order. Returns the
   * values to write (by field id), maybe filled in; a refusal or a broken rule stops the save. They
   * run as the home, in the practice copy when the save is a draft preview's.
   */
  async function beforeSave(ctx, table, action, values, previous, clean) {
    return applyRules(await rulesFor(ctx, table, action), ctx, table, action, values, previous, clean);
  }

  /**
   * The same rules, read once for many saves (an import): returns `{ apply, flush }`. apply(values,
   * previous) runs them as beforeSave does, but keeps each run's row; flush() writes the rows kept
   * so far together, so 500 rows under R rules cost one insert, not 500·R.
   */
  async function beforeSaveEach(ctx, table, action, clean) {
    const rules = await rulesFor(ctx, table, action);
    const runs = [];
    return {
      apply: (values, previous) => applyRules(rules, ctx, table, action, values, previous, clean, runs),
      flush: () => recordRuns(runs.splice(0), ctx.options)
    };
  }

  /**
   * Every enabled rule of the home for this table and action, in key order: the live rules; in a draft's preview, its
   * app's draft's rules in place of that app's live ones (D-139).
   */
  const rulesFor = (ctx, table, action) => apps.scriptDrafts.rules(ctx, { kind: "rule", enabled: true, ruleTable: table.id, ruleOn: action, appLive: true });

  const ruleActor = ruleActorOf(whoActed);

  async function applyRules(rules, ctx, table, action, values, previous, clean, runs = null) {
    let next = values;
    const actor = rules.length ? await ruleActor(ctx) : null;
    for (const row of rules) {
      const record = scriptRecord(table, { ...(previous || {}), ...next, id: previous?.id ?? "" });
      const outcome = await execute(
        row,
        {
          action,
          record,
          previous: previous ? scriptRecord(table, previous) : null,
          actor
        },
        { kind: "rule", table: table.key, by: ctx.via?.kind || null },
        ruleReach(ctx),
        runs,
        ctx.txOptions ?? ctx.options
      );
      if (!outcome.ok) {
        throw new GateError(400, failureSentence(row.summary, outcome.error, `A rule (${row.summary}) failed: `), {
          code: "apps_rule_failed",
          params: { rule: row.summary, reason: outcome.error }
        });
      }
      const result = outcome.value || {};
      if (result.refuse) throw new GateError(400, refusalWords(row, result.refuse), { code: "apps_rule_refused" });
      if (result.set && typeof result.set === "object") next = { ...next, ...clean(table, result.set) };
    }
    return next;
  }

  /**
   * The app's formula functions, ready for CEL: [{ name, arity, call }], and a key that changes
   * whenever one of them does (formula environments are cached by it).
   */
  const functionRows = async (appId, options, draft = false) => {
    // The draft's screens call the draft's functions (D-139), over the live ones; the live app's the live ones alone, read so.
    const filters = { appId, kind: "function", enabled: true, ...(draft ? {} : { draft: false }) };
    const rows = await appScripts.queryAll({ filters, sort: ["key"] }, passedOn(options));
    return draft ? asDrafted(rows) : rows;
  };
  async function functionsFor(appId, options, { draft = false } = {}) {
    const rows = await functionRows(appId, options, draft);
    if (!rows.length) return null;
    const engine = await ready();
    return {
      id: `${appId}:${rows.map((row) => `${row.key}@${row.version}`).join(",")}`,
      list: rows.map((row) => ({
        name: row.key,
        arity: row.settings.params?.length || 0,
        call: (...args) => runFunction(engine, row.code, args)
      }))
    };
  }

  /** For the browser: the same functions' code, run there by the same sandbox. */
  async function functionCode(appId, options, { draft = false } = {}) {
    return (await functionRows(appId, options, draft)).map((row) => ({
      name: row.key,
      params: row.settings.params || [],
      code: row.code,
      version: row.version
    }));
  }

  // ---- Jobs: timetables and watches, claimed once across servers; a run's call options are its script's home's ----
  const homeOf = (row) => ({ context: systemContext("due scripts").forWorkspace(row.workspaceId) });

  /** The next job whose timetable slot has come, taken with SKIP LOCKED and moved to its next slot (D-308: "home" its home's zone). */
  async function claimTimetable() {
    return appScripts.withTransaction({ context: systemContext("due scripts") }, async (txOptions) => {
      const [row] = await appScripts.claim(DUE_TIMETABLE, { ...txOptions, fields: SCRIPT_FIELDS });
      if (!row) return null;
      const settings = await zonedSettings(row.settings, () => homeZone.zoneOf(homeOf(row)));
      await appScripts.patch(row.id, { nextRunAt: nextSlot(settings).toISOString() }, { ...txOptions, returning: "none" });
      return { row, input: { at: new Date().toISOString(), every: settings.every, timeZone: settings.timeZone || "UTC" } };
    });
  }

  /**
   * The next job watching a table that has changes since its cursor, taken with SKIP LOCKED: its
   * cursor moves to the horizon, and the changes it hasn't seen are matched as a watch's are.
   */
  async function claimWatch(matchChanges) {
    return appScripts.withTransaction({ context: systemContext("due scripts") }, async (txOptions) => {
      // The change horizon, read in the claim's transaction.
      const horizon = await appScripts.changeHorizon(txOptions);
      const candidates = await repository.watchingScriptsWithNews(horizon, txOptions);
      const [row] = candidates.length
        ? await appScripts.claim(
          { filters: { id: candidates, kind: "job", enabled: true, appLive: true }, sort: ["id"], take: 1 },
          { ...txOptions, fields: SCRIPT_FIELDS }
        )
        : [];
      if (!row) return null;
      const home = { ...txOptions, ...homeOf(row) };
      const watch = row.settings.watch;
      await appScripts.patch(row.id, { cursor: horizon }, { ...home, returning: "none" });
      const table = (await registry.loadTables(home)).find((entry) => entry.id === watch.table && !entry.obsolete);
      if (!table) return { row: null };
      // The script's own writes never set it off again.
      const { matches, count } = await matchChanges(home, {
        table,
        on: watch.on,
        cursor: row.cursor,
        horizon,
        condition: watch.condition,
        skip: (event) => event.via?.scriptId === row.id,
        keep: 100,
        everyone: true,
        withKind: true,
        // Its changes are read as its person, as its run is (D-138): none once they left reaches only open tables.
        person: row.runsAsUserId ?? null
      });
      return count ? { row, input: { changes: matches, more: count - matches.length } } : { row: null };
    });
  }

  /**
   * A due job a copy's check refuses (D-338) does nothing: its slot or its changes pass, as claimed, and its run says why,
   * in the check's words or Mercbot's. Answers whether it was refused.
   */
  async function refusedWork(row, via) {
    const answer = await mayWork({ kind: "job", workspaceId: row.workspaceId, subjectId: row.id, userId: row.runsAsUserId ?? null });
    if (answer.ok) return false;
    const error = `Didn't run: ${answer.message || "this home's jobs can't start right now."}`;
    await appScriptRuns.create({ scriptId: row.id, ms: 0, calls: 0, ok: false, error, log: null, via: { ...via, refused: true } }, { ...homeOf(row), returning: "none" });
    return true;
  }

  /**
   * Called by the watches loop: runs the due jobs, each slot or batch once, at most `max`; answers whether it hit `max`.
   * A copy's check is asked before each starts (refusedWork).
   */
  async function runDue({ matchChanges, max = 20 }) {
    for (let count = 0; count < max; count += 1) {
      const claimed = (await claimTimetable()) || (await claimWatch(matchChanges));
      if (!claimed) return false;
      if (claimed.row) {
        const via = { kind: claimed.input.changes ? "watch" : "timetable" };
        if (!(await refusedWork(claimed.row, via))) await execute(claimed.row, claimed.input, via, null, null, homeOf(claimed.row));
      }
    }
    return true;
  }

  /** Keeps each script's newest RUNS_KEPT runs and its coding rounds (pruneRounds), and apps' recent send counts. */
  async function prune() {
    const options = { context: systemContext("prune old script runs") };
    await Promise.all([connectedApps.prune(options), webhooks.prune(options), sending.prune(options)]);
    await pruneRuns(repository, appScriptRuns, options);
    await pruneRounds(repository, appScriptRounds, options);
  }

  const appOf = (slug, options) => apps.find(slug, options);
  const close = () => pool.close();

  return Object.freeze({
    appOf,
    recordRound,
    checkScript,
    runTests,
    test,
    save,
    saveAll,
    remove,
    rename: createScriptRename({ apps, appScripts, save, remove }),
    // readable-check: allow setter-seam - not a slot: switches a script off or on
    setEnabled,
    list,
    overview,
    runNamed,
    runTool,
    layerFor,
    beforeSave,
    beforeSaveEach,
    functionsFor,
    functionCode,
    runDue,
    prune,
    forgetPerson,
    confirmConnected: connectedApps.confirm,
    sending,
    connectedGuide,
    web,
    close
  });
}
