import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { publishIn } from "@local/notices/server/publishIn";
import { tellAppsChanged } from "./appsNews.js";
import { calculatedUsing, isCalculated } from "../shared/calculated.js";
import { viewBody } from "../shared/check.js";
import { expandApp } from "../shared/library.js";
import { isAppIcon } from "../shared/appIcons.js";
import { DEFAULT_THEME, HEX_COLOUR, checkTheme, appLook, effectiveTheme } from "../shared/theme/index.js";
import { mapBots, mapViews, toNames, viewsIn } from "../shared/definitions.js";
import { removeFieldFromApp, screenNames } from "../shared/removal.js";
import { listedStored } from "../shared/visitorAccess.js";
import { MOST_PINS } from "../shared/index.js";
import { createAppVisitorAccess } from "./appVisitorAccess.js";
import { checkJobReach } from "./jobReach.js";
import { createAppChecks } from "./appChecks.js";
import { homeIdOf } from "./callOptions.js";
import { internalOnly } from "./appConnectedAccess.js";
import { RegistryError, frozen, holdHomeOf, keepLayerField, keepOwnerField, newId } from "./registry.js";
import { pageBefore } from "./validate.js";
import { asDrafted, createScriptDrafts, publisherOf } from "./scriptDrafts.js";
import { createHomeZone } from "./homeZone.js";
import { versionGuide } from "./appBots.js";
import { builderShownOf, createBuilderOf } from "./appBuilder.js";

// How many versions a page of an app's version list holds.
const VERSIONS_PAGE = 50;
// What apps.get reads of a version: what it answers, never its scripts and guide (kept for restoring and bots' turns).
const VERSION_SHOWN = Object.freeze(["number", "publishedAt", "summary", "definition"]);
// A draft refused at Publish for the save's findings, which go between these words (D-283, 2026-12-08).
const PUBLISH_REFUSED = Object.freeze({
  opening: "Not published: the draft doesn't pass today's checks.",
  closing: "Ask the Builder to fix the app, then publish again."
});
// Route names under /apps can't be app slugs.
const ROUTE_NAMES = ["builder", "pins", "data", "watches", "retired"];

const slugFrom = (name) =>
  String(name)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48) || "app";

const withoutStyle = ({ style: _style, ...body }) => body;

/** An app record (the apps handle's) as people and bots see it. */
const toApp = (record) => ({
  id: record.id,
  slug: record.slug,
  kind: record.kind ?? "app",
  name: record.name,
  icon: record.icon,
  // A bot's picture on its tile, in place of the set one (D-141); null shows the set picture.
  picture: record.picture ?? null,
  color: record.color,
  visibility: record.visibility,
  liveVersionId: record.liveVersionId ? String(record.liveVersionId) : null,
  draftVersionId: record.draftVersionId ? String(record.draftVersionId) : null,
  publicAt: record.publicAt ?? null,
  connectedAccess: record.connectedAccess ?? [],
  // What its jobs and public forms may send (D-137), as owners and admins set it.
  sending: record.sending ?? null,
  madeByBotId: record.madeByBotId ? String(record.madeByBotId) : null,
  madeByUserId: record.madeByUserId ? String(record.madeByUserId) : null,
  themeOverride: record.theme ?? null,
  templateKey: record.templateKey ?? null,
  templateVersion: record.templateVersion ?? null,
  // Its template's upgrades it has run, by id (D-169).
  templateUpgrades: record.templateUpgrades ?? [],
  // Changed from its template, so it no longer follows it (D-141).
  forked: Boolean(record.forkedAt),
  // A copy that started fresh, with its own tables: its number (templateCopies.js).
  templateCopy: record.templateCopy ?? null,
  // The bot it comes with (D-144), whose its AI work is; null for the home's main bot.
  botId: record.botId ? String(record.botId) : null,
  updatedAt: record.updatedAt
});

/**
 * The live and draft versions of the apps the filters select, as [app, version] pairs: the apps in name order (an
 * app's id is random), then their versions in one read.
 * @param {{ apps: object, appVersions: object }} resources the apps and app versions handles
 * @param {object} filters
 * @param {object} options
 */
export async function liveAndDraftVersions({ apps, appVersions }, filters, options) {
  const found = await apps.queryAll({ filters, sort: ["name"], fields: ["name", "slug", "liveVersionId", "draftVersionId"] }, passedOn(options));
  const ids = found.flatMap((app) => [app.liveVersionId, app.draftVersionId]).filter(Boolean).map(String);
  // Their definitions alone: a version's scripts and guide (code and prose, often larger than its screens) aren't read.
  const versions = ids.length ? await appVersions.queryAll({ filters: { id: ids }, fields: ["definition"] }, passedOn(options)) : [];
  const byId = new Map(versions.map((version) => [String(version.id), version]));
  return found.flatMap((app) => [app.liveVersionId, app.draftVersionId]
    .filter(Boolean)
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map((version) => [app, version]));
}

/**
 * Marks an app made from a template a fork (D-141) as a change of its screens or scripts that didn't come from the
 * template is saved, in that change's transaction: from then on it no longer follows its template.
 */
const forkOf = (appRows) => async (app, txOptions) => {
  if (!app.templateKey || app.forkedAt) return;
  await appRows.patch(String(app.id), { forkedAt: new Date().toISOString() }, { ...txOptions, returning: "none" });
};


/** The next version number of an app: its highest so far, plus one. */
const nextNumberOf = (appVersions) => async (appId, txOptions) => {
  const [{ highest = null } = {}] = await appVersions.aggregate({ measures: { highest: { max: "number" } }, filters: { appId } }, txOptions);
  return Number(highest ?? 0) + 1;
};

// How many versions' derived definitions a server keeps (createDerivedDefinitions): the apps open on it lately.
const DERIVED_KEPT = 32;

/**
 * Each version's definition by names (toNames) and as its screens run (expandApp), worked out once per server, not on
 * every screen request (2–6 ms of CPU each for the bigger apps): kept by version id while the definition its row holds
 * and the home's tables are the same (the registry keeps its table objects while a reload finds them unchanged), the
 * newest DERIVED_KEPT versions. The definition read is compared as written out (0.1–0.5 ms), not by the row's
 * updatedAt: a write that leaves updatedAt as it was (a migration's, SQL's, two in one millisecond) still changes what
 * is worked out, so no server answers from an old one (D-15). Frozen: nothing may change what every request shares.
 */
function createDerivedDefinitions() {
  const kept = new Map(); // version id → { stamp (its definition written out), tables, named, running }
  /** The version `row`'s definition by names, on `tables`. */
  function named(row, tables) {
    const id = String(row.id);
    const stamp = JSON.stringify(row.definition ?? null);
    let entry = kept.get(id);
    if (!entry || entry.stamp !== stamp || entry.tables !== tables) {
      entry = { stamp, tables, named: frozen(toNames(row.definition, tables)), running: null };
    }
    kept.delete(id);
    kept.set(id, entry);
    if (kept.size > DERIVED_KEPT) kept.delete(kept.keys().next().value);
    return entry.named;
  }
  /** `definition` as its screens run: worked out once for `named` itself, whose bots and views needed no names. */
  function running(namedDefinition, definition, tables) {
    const entry = namedDefinition ? [...kept.values()].find((each) => each.named === namedDefinition && each.tables === tables) : null;
    if (!entry || definition !== namedDefinition) return expandApp(definition, tables);
    entry.running ??= frozen(expandApp(definition, tables));
    return entry.running;
  }
  return Object.freeze({
    named,
    running
  });
}

/**
 * An app's addVersion for several apps at once (`entries`: { appId, definition }), each its own next number, in the same
 * statements for 2 apps as for 20: the apps locked together, their numbers read in one aggregate, the versions, the
 * apps' live versions and the audit entries written a batch each. Answers each app's new number by its id.
 */
const versionsAdder = ({ appRows, appVersions, auditEvents }) => async function addVersions(entries, actor, summary, kind, txOptions) {
  if (!entries.length) return new Map();
  const appIds = entries.map((entry) => String(entry.appId));
  const locked = await appRows.lockMany([...appIds].sort(), { ...txOptions, fields: ["slug"] });
  const highest = await appVersions.aggregate({ groupBy: ["appId"], measures: { highest: { max: "number" } }, filters: { appIds } }, txOptions);
  const numbers = new Map(appIds.map((id) => [id, 1]));
  for (const row of highest) numbers.set(String(row.appId), Number(row.highest ?? 0) + 1);
  const written = { summary, kind, createdBy: actor, publishedAt: new Date().toISOString() };
  const made = await appVersions.createMany(
    entries.map(({ appId, definition }) => ({ appId: String(appId), number: numbers.get(String(appId)), definition, ...written })),
    { ...txOptions, returning: "records" }
  );
  await appRows.patchMany(made.map((version) => ({ id: String(version.appId), liveVersionId: String(version.id) })), { ...txOptions, returning: "none" });
  const published = (appId) => ({ number: numbers.get(appId), kind, summary });
  await auditEvents.createMany(
    appIds.map((appId) => ({ actor, via: { kind: "app", appId }, action: "app", changes: { publishedVersion: published(appId) } })),
    { ...txOptions, returning: "none" }
  );
  const slugOf = new Map(locked.map((app) => [String(app.id), app.slug]));
  await tellAppsChanged(txOptions, made.map((version) => ({ slug: slugOf.get(String(version.appId)), liveVersionId: version.id })));
  return numbers;
};

/**
 * The home's pinned apps (D-35, 2026-12-07: the home's, the same for everyone in it; who may change them is the route's),
 * the home's live ones of the first MOST_PINS asked for (the list the sidebar sends: its pins and the one added), in the order
 * asked; its pins of removed apps stay after them, to come back with those apps (D-149). The home is held first
 * (holdHome): the old pins are locked to go before the new ones name the home. Everyone with a page open in the home
 * hears of it (tellAppsChanged).
 */
const pinsSetter = (appRows, homeAppPins, holdHome) => async function setPins(appIds = [], options) {
  // The MOST_PINS kept at most, cut before the read: a long list from the client never reaches the query.
  const asked = [...new Set(Array.isArray(appIds) ? appIds : [])].filter((id) => typeof id === "string").slice(0, MOST_PINS);
  // Of the apps asked for, the home's live ones.
  const known = new Set(asked.length
    ? (await appRows.queryAll({ filters: { id: asked, retired: false }, fields: ["slug"] }, passedOn(options))).map((app) => app.id)
    : []);
  const wanted = asked.filter((id) => known.has(id));
  await homeAppPins.withTransaction(options, async (txOptions) => {
    await holdHome(txOptions);
    // The home's pins of removed apps stay, after these, to come back with them (D-149).
    const pinned = (await homeAppPins.queryAll({ sort: ["position"] }, passedOn(txOptions))).map((pin) => pin.appId);
    const removed = pinned.length ? await appRows.queryAll({ filters: { id: pinned, retired: true }, fields: ["slug"] }, passedOn(txOptions)) : [];
    const gone = new Set(removed.map((app) => app.id));
    const kept = pinned.filter((id) => gone.has(id));
    await homeAppPins.deleteWhere({}, { ...txOptions, all: true });
    const rows = [...wanted, ...kept].map((appId, position) => ({ appId, position }));
    if (rows.length) await homeAppPins.createMany(rows, { ...txOptions, returning: "none" });
    await tellAppsChanged(txOptions);
  });
  return wanted;
};

/**
 * The home's apps made from ready-made templates, by template key, each key's apps oldest first ({ slug, name, ... }),
 * or (`key`) only that template's: a template makes one app in a home, and more only as copies asked for (D-141).
 */
const templateAppsOf = (appRows) => async (options, key = null) => {
  const filters = { retired: false, ...(key ? { templateKey: String(key) } : { fromTemplate: true }) };
  return Map.groupBy(await appRows.queryAll({ filters, sort: ["createdAt"] }, passedOn(options)), (app) => app.templateKey);
};

/** An app's use of a field as its removal shows it, with each screen it changes by the name people know it by, never its key. */
function usedWithScreens({ app, slug, version, definition, changes, widened }) {
  const names = screenNames(definition);
  const keys = new Set([...changes, ...widened].map((entry) => entry.screen));
  const screens = Object.fromEntries([...keys].map((key) => [key, names[key] ?? key]));
  return { app, slug, version, screens, changes, widened };
}

/**
 * One app or view of the home by id, retired or not (`kind` narrows it), for the bots' chats and settings: with its
 * live version's id and number (null before it's published) and its draft's id (null when none is waiting).
 */
const findAppOf = ({ appRows, appVersions }) => async function findApp(appId, options, { kind } = {}) {
  const { records: [app] } = await appRows.query(
    {
      filters: { id: String(appId || ""), ...(kind ? { kind } : {}) },
      fields: ["id", "name", "slug", "kind", "liveVersionId", "draftVersionId"],
      page: { size: 1 }
    },
    passedOn(options)
  );
  if (!app) return null;
  const live = app.liveVersionId
    ? await appVersions.get(String(app.liveVersionId), { fields: ["number"] }, { ...passedOn(options), missing: "skip" })
    : null;
  return {
    id: app.id,
    name: app.name,
    slug: app.slug,
    kind: app.kind ?? "app",
    liveVersionId: app.liveVersionId ? String(app.liveVersionId) : null,
    liveVersion: live?.number ?? null,
    draftVersionId: app.draftVersionId ? String(app.draftVersionId) : null
  };
};

/**
 * The home's apps by slug, those still in use (`slugs` at most a handful: a chat's drafted apps), each as findApp answers
 * one: two reads whatever their number, the apps then their live versions' numbers. An app removed since isn't among them.
 */
const findAppsOf = ({ appRows, appVersions }) => async function findApps(slugs, options) {
  const wanted = [...new Set((slugs || []).map(String))];
  if (!wanted.length) return [];
  const found = await appRows.queryAll(
    { filters: { slugs: wanted, kind: "app", retired: false }, fields: ["id", "name", "slug", "kind", "liveVersionId", "draftVersionId"] },
    passedOn(options)
  );
  const liveIds = found.map((app) => app.liveVersionId).filter(Boolean).map(String);
  const versions = liveIds.length ? await appVersions.queryAll({ filters: { id: liveIds }, fields: ["id", "number"] }, passedOn(options)) : [];
  const numbers = new Map(versions.map((version) => [String(version.id), version.number]));
  return found.map((app) => ({
    id: app.id,
    name: app.name,
    slug: app.slug,
    kind: app.kind ?? "app",
    liveVersionId: app.liveVersionId ? String(app.liveVersionId) : null,
    liveVersion: app.liveVersionId ? numbers.get(String(app.liveVersionId)) ?? null : null,
    draftVersionId: app.draftVersionId ? String(app.draftVersionId) : null
  }));
};

/**
 * Reading the home's apps by name, however many it has: `appsNamed`, those called `name`, any case, not removed, two at
 * most, enough to tell one from several (go_to); and `searchViews`, its views whose name has the text, in name order
 * (D-55): every one, whoever's chat made it (D-66).
 * @param {object} appRows the apps' table handle
 */
function nameReads(appRows) {
  async function appsNamed(name, options) {
    const { records } = await appRows.query({ filters: { retired: false, nameInAnyCase: String(name) }, sort: ["name"], page: { size: 2 } }, passedOn(options));
    return records.map(toApp);
  }
  async function searchViews(text, options, { limit = 5 } = {}) {
    const { records: views } = await appRows.query(
      { filters: { kind: "view", retired: false, nameHas: String(text) }, sort: ["name"], fields: ["slug", "name"], page: { size: limit } },
      passedOn(options)
    );
    return views.map(({ slug, name }) => ({ slug, name }));
  }
  return { appsNamed, searchViews };
}

/**
 * A home's apps: their versions, their look and the Builder (D-35). Everyone in the home uses every one (D-66).
 * Definitions are stored by ids and handed out by name.
 * The Builder's changes go into one draft; a person publishes it as the next numbered version.
 * Published versions are kept and can be restored (as a new version). Every method takes the call's
 * options last: the handles keep each read and write in the home they name.
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources the apps
 *   feature's handles
 * @param {{ directory: { listHomeBots: Function, findBot: Function, liveMainBot: Function, ensureMainBot: Function }, chats: {
 *   appChat: Function, changeAppBuilder: Function, peopleOf: Function, everyoneIn: Function }, messages: { append: Function } }}
 *   dependencies.records mercbot.bots.records
 * @param {import("@local/notices/server/types").Notices} dependencies.notices an app chat's people hear its Builder changed
 * @param {import("./types.js").Registry} dependencies.registry
 * @param {import("./types.js").Anyapi} dependencies.anyapi
 * @param {import("./types.js").Practices} dependencies.practices drafts' practice copies (D-71), cleared on publishing
 * @param {{ lock: (homeId: string, options: object) => Promise<{ id: string } | null> }} dependencies.homes JSKIT's
 *   workspaces repository, whose row lock holds a home's row
 * @param {{ zoneOf: Function }} [dependencies.homeZone] the home's time zone, which a job on it is timed in (D-308)
 */
export function createApps({ resources, records, registry, anyapi, practices, notices, homes, homeZone = createHomeZone({ resources }) }) {
  const { apps: appRows, appVersions, appScripts, appSettings, appThemes, appFields, appTables, auditEvents, appJobs } = resources;
  const holdHome = holdHomeOf(homes);
  const scriptDrafts = createScriptDrafts({ appScripts, apps: appRows, appVersions, holdHome, homeZone });
  const templateApps = templateAppsOf(appRows);
  const fork = forkOf(appRows);
  const nextNumber = nextNumberOf(appVersions);
  const findApp = findAppOf({ appRows, appVersions });
  const findApps = findAppsOf({ appRows, appVersions });
  const addVersions = versionsAdder({ appRows, appVersions, auditEvents });
  const derived = createDerivedDefinitions();

  /** What only an app does (a draft, publishing, public screens, scripts, a Builder chat): a view refuses it. */
  function notAView(app, what) {
    if (app.kind === "view") throw new RegistryError(409, `A view can't ${what}.`, { code: "apps_view_refused", params: { what } });
  }

  const audit = (entry, txOptions) => auditEvents.create(entry, { ...txOptions, returning: "none" });

  /** An app or view of the home by slug or id; a retired view (D-62) keeps its row and key, but nothing finds it any more. */
  async function find(slugOrId, options) {
    const query = { filters: { slugOrId: String(slugOrId), retired: false }, page: { size: 1 } };
    const { records: found } = await appRows.query(query, passedOn(options));
    if (!found[0]) throw new RegistryError(404, `No app "${slugOrId}".`, { code: "apps_app_not_found", params: { app: slugOrId } });
    return found[0];
  }

  /**
   * The home's app at this public address (its slug) while it is public and not removed (D-149), else null. Whether it
   * is live and what visitors reach of it is for whoever serves its visitors to check.
   */
  async function findPublic(slug, options) {
    const { records } = await appRows.query({ filters: { slug: String(slug), retired: false }, page: { size: 1 } }, passedOn(options));
    return records[0]?.publicAt ? records[0] : null;
  }

  /**
   * The home's apps and views, which everyone in it uses (D-66), with the home's pins (D-35; `withPins: false` for a bot);
   * `kind` ("app" or "view") keeps one kind.
   */
  async function list({ withPins = true, kind = null } = {}, options) {
    const found = await appRows.queryAll({ filters: { retired: false, ...(kind ? { kind } : {}) }, sort: ["name"] }, passedOn(options));
    const pins = withPins ? await resources.homeAppPins.queryAll({ sort: ["position"] }, passedOn(options)) : [];
    // A removed app's pin is kept for when it's brought back (D-149), and isn't one meanwhile.
    const listed = new Set(found.map((app) => app.id));
    return { apps: found.map(toApp), pins: pins.map((pin) => pin.appId).filter((id) => listed.has(id)) };
  }

  /**
   * A new app or view, under the next free slug of its name. The apps already under that name are
   * locked first, so two saved together take turns and the second takes the next slug; only a
   * name's first two can still race for its slug, and the loser's retry reads the winner's.
   */
  async function createApp(actor, input = {}, options) {
    const name = String(input.name || "").trim().slice(0, 80);
    if (!name) throw new RegistryError(400, "An app needs a name.", { code: "apps_app_name_missing" });
    // A picture from the app icons (APP_ICON_NAMES); one it doesn't know draws as "apps".
    const icon = isAppIcon(input.icon) ? input.icon : "apps";
    // Without a colour, the first of the app colours (Ink, src/theme/palettes.js), as the apps' look starts.
    const color = HEX_COLOUR.test(String(input.color || "")) ? input.color : DEFAULT_THEME.color;
    const base = ROUTE_NAMES.includes(slugFrom(name)) ? `${slugFrom(name)}-app` : slugFrom(name);
    // Who it was made for and the bot that made it: a view's, and an app the Builder makes (its drafts float as that
    // person's bubbles alone, appBubbles.js isOwnDraft).
    const made = {
      ...(input.kind === "view" ? { kind: "view" } : {}),
      madeByUserId: input.madeByUserId ?? null,
      madeByBotId: input.madeByBotId ?? null
    };
    return retryLostInsertRace(options, () => appRows.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const taken = new Set((await appRows.lockWhere({ slugFamily: base }, { ...txOptions, fields: ["slug"] })).map((app) => app.slug));
      let slug = base;
      for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
      const row = { id: newId("a"), slug, name, icon, color, ...made };
      await appRows.create(row, { ...txOptions, returning: "none" });
      await audit({ actor, via: { kind: "app", appId: row.id }, action: "app", changes: { createdApp: { slug, name } } }, txOptions);
      await tellAppsChanged(txOptions, [{ slug, liveVersionId: null }]);
      return toApp({ ...row, visibility: "internal" });
    }));
  }

  /**
   * Notes the ready-made template an app was made or last updated from, and that template's version (D-130), and the
   * bot it comes with; `cameWith` ({ actor, app, bots }), the bots an app takes on an update, says so in the home's
   * Activity, a note for each (D-148, D-297). `upgrades`, the ids of its template's upgrades it has run (D-169), replaces those it had.
   */
  async function markTemplate(appId, { key, version, botId, copy, upgrades, cameWith = null }, options) {
    const extra = {
      ...(botId ? { botId: String(botId) } : {}),
      ...(copy ? { templateCopy: copy } : {}),
      ...(upgrades ? { templateUpgrades: upgrades } : {})
    };
    await appRows.patch(String(appId), { templateKey: key, templateVersion: version, ...extra }, { ...passedOn(options), returning: "none" });
    for (const bot of cameWith?.bots || []) {
      const appBot = { app: cameWith.app, bot: bot.name, botId: String(bot.id) };
      await audit({ actor: cameWith.actor, via: { kind: "app", appId: String(appId) }, action: "app", changes: { appBot } }, passedOn(options));
    }
  }

  /** The home's bots that a button can hand a task to, in id order. */
  const botsOf = (options) => records.directory.listHomeBots(passedOn(options));

  /** One bot of the home that a button can hand a task to by its id, or null. */
  const botOf = async (botId, options) =>
    (/^\d+$/u.test(String(botId ?? "")) ? records.directory.findBot(String(botId), passedOn(options)) : null);

  /**
   * version: "live" (default), "draft" (falls back to live), or a version id.
   * Hand-off steps are stored with bot ids; people and the Builder see names. The runtime asks
   * for ids (`botNames: false`), and the screens as they run (`running`).
   */
  async function get(slugOrId, { version = "live", botNames = true, running = false } = {}, options) {
    const app = await find(slugOrId, options);
    const versionId = version === "draft" ? app.draftVersionId || app.liveVersionId : version === "live" ? app.liveVersionId : version;
    const versionQuery = { filters: { id: String(versionId), appId: app.id }, fields: VERSION_SHOWN, page: { size: 1 } };
    const row = versionId ? (await appVersions.query(versionQuery, passedOn(options))).records[0] ?? null : null;
    const tables = await registry.loadTables(options);
    const named = row ? derived.named(row, tables) : null;
    const definition = named ? await namedViews(await namedBots(named, botNames, options), options) : null;
    return {
      app: toApp(app),
      version: row ? { id: String(row.id), number: row.number, draft: !row.publishedAt, summary: row.summary } : null,
      definition: running ? derived.running(named, definition, tables) : definition, // records pieces as their parts (library.js)
      tables
    };
  }

  /**
   * The home's views with their live version: by names, for the save check and copies (D-55). `keys` (view keys)
   * keeps the views named there, and reads only their versions.
   */
  async function viewsOf(options, { keys = null } = {}) {
    if (keys && !keys.length) return [];
    const filters = { kind: "view", retired: false, live: true, ...(keys ? { slugs: keys.map(String) } : {}) };
    const views = await appRows.queryAll({ filters }, passedOn(options));
    const viewByVersion = new Map(views.map((view) => [String(view.liveVersionId), view]));
    const versions = viewByVersion.size
      ? await appVersions.queryAll({ filters: { id: [...viewByVersion.keys()] } }, passedOn(options))
      : [];
    const tables = await registry.loadTables(options);
    return versions.map(({ id, number, definition }) => {
      const view = viewByVersion.get(String(id));
      const body = viewBody(toNames(definition, tables));
      return { id: view.id, key: view.slug, title: view.name, number, params: body.params || {}, body: withoutStyle(body) };
    });
  }

  /**
   * A view part or a copy shows its view by key (the view may have gone: then it's left as it is). Only the views the
   * definition names are read, retired ones too.
   */
  async function namedViews(definition, options) {
    const ids = viewsIn(definition);
    if (!ids.size) return definition;
    const views = await appRows.queryAll({ filters: { kind: "view", id: [...ids] }, fields: ["slug"] }, passedOn(options));
    const keys = new Map(views.map((view) => [view.id, view.slug]));
    return mapViews(definition, (id) => keys.get(id) ?? null);
  }

  async function namedBots(definition, botNames, options) {
    if (!botNames) return definition;
    const names = new Map((await botsOf(options)).map((bot) => [String(bot.id), bot.name]));
    return mapBots(definition, (id) => names.get(String(id)) ?? "(removed bot)").definition;
  }

  // The save's checks, the one copy a save, a publish and a restore run (D-283, 2026-12-08).
  const checks = createAppChecks({ registry, botsOf, viewsOf, namedViews, namedBots, appScripts });

  async function saveDraft(actor, slugOrId, definition, summary = "", options, { fromTemplate = false, builder = false, movesNoScreen = false } = {}) {
    const app = await find(slugOrId, options);
    notAView(app, "have a draft");
    // The draft's scripts (D-139): what the draft's buttons and screens run.
    const drafted = asDrafted(await appScripts.queryAll({ filters: { appId: app.id } }, passedOn(options)));
    const before = builder ? (await get(app.id, { version: "draft" }, options)).definition : undefined; // pieces (D-177)
    // A save that moves no screen (a view's copy updated, a test kept) doesn't ask an app saved before D-211 for the
    // parents it never had; the Builder's own saves do. The check's names as ids are what's stored.
    const checking = { before, parents: !movesNoScreen };
    const { errors, checked, views, expanded, bots, tables } = await checks.findingsOf(definition, drafted, options, checking);
    if (errors.length) return { errors };
    const ids = new Map(bots.map((bot) => [bot.name, String(bot.id)]));
    const viewIds = new Map(views.map((view) => [view.key, view.id]));
    const { definition: named } = mapBots(checked.ids, (name) => ids.get(name) ?? null);
    const stored = mapViews(named, (key) => viewIds.get(key) ?? null);
    return appVersions.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const current = await find(slugOrId, txOptions);
      if (!fromTemplate) await fork(current, txOptions);
      // With its app guide (D-147), written here once, never per chat turn.
      const fields = { definition: stored, guide: versionGuide(current, expanded, tables, drafted), summary: String(summary).slice(0, 2000), createdBy: actor, kind: "builder" };
      let draftId = current.draftVersionId;
      if (draftId) {
        await appVersions.patch(String(draftId), fields, { ...txOptions, returning: "none" });
      } else {
        draftId = await appVersions.create({ appId: current.id, ...fields }, { ...txOptions, returning: "id" });
        await appRows.patch(current.id, { draftVersionId: String(draftId) }, { ...txOptions, returning: "none" });
      }
      return { errors: [], draftVersionId: String(draftId) };
    });
  }

  /**
   * A new live version of an app, in the caller's transaction. One at a time for an app, so saves made together each
   * get their own number.
   */
  async function addVersion(app, actor, definition, summary, kind, txOptions) {
    await appRows.lock(app.id, txOptions);
    const number = await nextNumber(app.id, txOptions);
    const id = await appVersions.create(
      { appId: app.id, number, definition, summary, kind, createdBy: actor, publishedAt: new Date().toISOString() },
      { ...txOptions, returning: "id" }
    );
    await appRows.patch(app.id, { liveVersionId: String(id) }, { ...txOptions, returning: "none" });
    await audit({ actor, via: { kind: "app", appId: app.id }, action: "app", changes: { publishedVersion: { number, kind, summary } } }, txOptions);
    await tellAppsChanged(txOptions, [{ slug: app.slug, liveVersionId: id }]);
    return { versionId: String(id), number };
  }

  // What a public app's visitors reach, as people see, narrow and widen it (D-66).
  const visitorAccessOf = createAppVisitorAccess({ resources, registry, find, addVersion, notAView });

  /**
   * Publishing is a person's action; it turns the draft into the next live version. On a public app, wider visitor
   * access needs an owner or admin (`canManage`), as does a new or changed job that works on everyone's records of a
   * personal table (jobReach.js). The draft's practice copy goes with it (D-71): the live app only has the live records.
   */
  async function publish(actor, slugOrId, { canManage = false } = {}, options) {
    return appRows.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const app = await appRows.lock((await find(slugOrId, txOptions)).id, txOptions);
      notAView(app, "be published");
      if (!app.draftVersionId) throw new RegistryError(409, "There is no draft to publish.", { code: "apps_draft_missing" });
      const draft = await appVersions.get(String(app.draftVersionId), {}, txOptions);
      // Checked again as it goes live (D-283, 2026-12-08): a draft saved before a rule is held to today's.
      const scriptRows = await appScripts.queryAll({ filters: { appId: app.id } }, passedOn(txOptions));
      const drafted = asDrafted(scriptRows);
      await checks.mustPass(app, draft.definition, drafted, txOptions, PUBLISH_REFUSED);
      await visitorAccessOf.checkWidening(app, draft.definition, canManage, txOptions);
      const tables = await registry.loadTables(txOptions);
      // A new or changed job on everyone's records of a personal table is an owner's or admin's (D-145, amended 2026-12-23).
      checkJobReach(app, drafted, scriptRows.filter((row) => !row.draft), tables, canManage);
      const number = await nextNumber(app.id, txOptions);
      // The draft's scripts go live with it, kept with the version as they are now (D-139), and its guide written with them (D-147).
      // Each script it makes live names who did (D-138, amended 2026-12-23): a screen's, a button's or a rule's reaches a
      // private table only as far as they may.
      const scripts = await scriptDrafts.publish(app.id, publisherOf(actor, app), txOptions);
      const guide = versionGuide(app, await namedBots(toNames(draft.definition, tables), true, txOptions), tables, scripts);
      await appVersions.patch(String(draft.id), { number, publishedAt: new Date().toISOString(), createdBy: actor, scripts, guide }, { ...txOptions, returning: "none" });
      await appRows.patch(app.id, { liveVersionId: String(draft.id), draftVersionId: null }, { ...txOptions, returning: "none" });
      await practices.remove(draft.id, txOptions);
      const publishedVersion = { number, kind: draft.kind, summary: draft.summary };
      await audit({ actor, via: { kind: "app", appId: app.id }, action: "app", changes: { publishedVersion } }, txOptions);
      await tellAppsChanged(txOptions, [{ slug: app.slug, liveVersionId: draft.id }]);
      return { versionId: String(draft.id), number };
    });
  }

  /**
   * Restoring makes an earlier version live again, as a new version. One from before visitor access
   * (D-66) comes back with its earlier visitor rules written as visitor access; on a public app,
   * restoring wider visitor access needs an owner or admin, as publishing does.
   */
  async function restore(actor, slugOrId, versionId, { canManage = false } = {}, options) {
    return appRows.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const app = await find(slugOrId, txOptions);
      const id = String(versionId ?? ""); // a number: anything else names no version, and never reaches the database
      const { records: [old] } = /^\d{1,18}$/u.test(id)
        ? await appVersions.query({ filters: { id, appId: app.id, published: true }, page: { size: 1 } }, txOptions)
        : { records: [] };
      if (!old) throw new RegistryError(404, "No such published version.", { code: "apps_version_not_found" });
      const tables = await registry.loadTables(txOptions);
      const definition = listedStored(old.definition, tables);
      // An app's older version goes live again only when it passes today's checks (D-283, 2026-12-08); a view's has its own.
      if (app.kind !== "view") {
        await checks.mustPass(app, definition, Array.isArray(old.scripts) ? old.scripts : null, txOptions, {
          opening: `Version ${old.number} wasn't restored: it doesn't pass today's checks.`,
          closing: "The live version stays as it is: ask the Builder to make these changes in the draft, then publish it.",
          params: { version: old.number }
        });
      }
      await visitorAccessOf.checkWidening(app, definition, canManage, txOptions);
      // A job it brings back that reaches a personal table, unlike the live one, is an owner's or admin's (D-145, amended).
      const live = await appScripts.queryAll({ filters: { appId: app.id, draft: false } }, passedOn(txOptions));
      checkJobReach(app, Array.isArray(old.scripts) ? old.scripts : [], live, tables, canManage);
      await fork(app, txOptions);
      const restored = await addVersion(app, actor, definition, `Restored version ${old.number}`, "restore", txOptions);
      // Its scripts come back too, as they went live with it (D-139).
      const scripts = await scriptDrafts.restore(app.id, old.scripts, publisherOf(actor, { ...app, forkedAt: true }), txOptions);
      await appVersions.patch(restored.versionId, { scripts }, { ...txOptions, returning: "none" });
      return restored;
    });
  }

  /**
   * An app's versions, newest first, a page at a time: `before` (a version id) gives the page after the
   * one that ended there, and `more` says whether one follows. Each is read without its definition.
   */
  async function versions(slugOrId, { before = null } = {}, options) {
    const older = pageBefore(before, "a version");
    const app = await find(slugOrId, options);
    const { records: rows, page } = await appVersions.query({
      filters: { appId: app.id, ...(older ? { beforeId: older } : {}) },
      sort: ["-id"],
      fields: ["number", "summary", "kind", "createdBy", "publishedAt"],
      page: { size: VERSIONS_PAGE }
    }, passedOn(options));
    const listed = rows.map((row) => ({
      id: String(row.id),
      number: row.number,
      summary: row.summary,
      kind: row.kind,
      by: row.createdBy,
      publishedAt: row.publishedAt,
      draft: !row.publishedAt,
      live: String(row.id) === String(app.liveVersionId)
    }));
    return { versions: listed, more: page.hasMore };
  }

  const setPins = pinsSetter(appRows, resources.homeAppPins, holdHome);

  // The home's Builder, which every home has (appBuilder.js, D-35, D-169).
  const builder = createBuilderOf({ appSettings, records, notices });

  /**
   * The app's chat with the Builder (D-41), which Ask Builder opens: made the first time anyone asks, Public, named
   * after the app, with the Builder and the person who asked in it, and found again after that, also when two pages
   * ask at once (records.chats.appChat). An app of another home is a 404; a view (D-66) has none.
   */
  async function appChat(slug, options) {
    const app = await find(slug, options);
    notAView(app, "have a Builder chat");
    const bot = await builder(options);
    return records.chats.appChat({ appId: String(app.id), botId: bot.id, title: app.name }, passedOn(options));
  }

  /**
   * A bot of the home made its Builder (D-35), by an owner or admin (the route's). The new Builder joins every app's
   * chat (D-41), where the old one stays a member until someone removes it, and each gets Mercbot's line (O26), in the
   * same transaction; their people hear of it after. Answers the Builder.
   */
  async function setBuilder(actor, botId, options) {
    const bot = botId == null ? null : await records.directory.findBot(String(botId), passedOn(options));
    if (!bot) throw new RegistryError(404, "That bot isn't in this home.", { code: "apps_bot_not_in_home" });
    if (bot.archivedAt) {
      throw new RegistryError(409, `${bot.name} is archived: resume it under Archived bots in Bots, then make it the Builder.`, { code: "apps_builder_archived", params: { name: bot.name } });
    }
    const changed = await appSettings.withTransaction(options, async (txOptions) => {
      const before = await builder(txOptions);
      // The home after that read (a home without its main bot makes it there, locking the home in a transaction of its own).
      await holdHome(txOptions);
      await appSettings.createMany([{ builderBotId: String(bot.id) }], {
        ...txOptions,
        onConflict: { keys: ["workspaceId"], action: "merge" },
        returning: "none"
      });
      await audit({ actor, via: { kind: "app" }, action: "app", changes: { builder: { id: String(bot.id), name: bot.name } } }, txOptions);
      if (before?.id === String(bot.id)) return [];
      const chatIds = await records.chats.changeAppBuilder({ toBotId: String(bot.id) }, passedOn(txOptions));
      // It leads each app's chat now (D-197), with the routines there (changeAppBuilder).
      const text = `${bot.name} is the Builder now, and leads this chat: it uses its computer and runs its routines.`;
      // Mercbot's line in each, written together however many apps the home has.
      await records.messages.appendLines(chatIds.map((chatId) => ({ chatId, kind: "event", body: { text } })), passedOn(txOptions));
      return chatIds;
    });
    await tellChanged(changed, options);
    return builder(options);
  }

  /** Each chat's people hear its members and messages changed, on any server, in one statement; a failure only warns. */
  async function tellChanged(chatIds, options) {
    if (!chatIds.length) return;
    try {
      const people = await records.chats.peopleOf(chatIds, passedOn(options));
      const homeId = String(homeIdOf(options));
      await notices.publishMany("bots", chatIds.flatMap((chatId) => {
        const keys = (people.get(chatId) ?? []).map((person) => person.user_id);
        return [
          { keys, event: { type: "chat", chatId, change: "members", homeId } },
          { keys, event: { type: "messages", chatId } }
        ];
      }));
    } catch (error) {
      console.warn("Telling an app chat's people of the new Builder failed; they see it on their next read.", error);
    }
  }

  /** Which tables each app's live and draft versions read or write; with `app` (an id), that app's only. */
  async function tablesUsed({ app: appId = null } = {}, options) {
    const used = new Map();
    const filters = { retired: false, ...(appId ? { id: String(appId) } : {}) };
    for (const [app, version] of await liveAndDraftVersions(resources, filters, options)) {
      const text = JSON.stringify(version.definition);
      for (const tableId of new Set(text.match(/\bt_[0-9a-z]{16}\b/gu) || [])) {
        if (!used.has(tableId)) used.set(tableId, new Map());
        used.get(tableId).set(app.id, { id: app.id, name: app.name, slug: app.slug });
      }
    }
    return new Map([...used].map(([tableId, apps]) => [tableId, [...apps.values()]]));
  }

  /** What removing a field would change, app by app, without changing anything: removed ones too, which come back (D-149). */
  async function fieldUses(fieldId, options) {
    const field = await appFields.get(String(fieldId), {}, { ...passedOn(options), missing: "skip" });
    if (!field) throw new RegistryError(404, "No such field.", { code: "apps_field_not_found" });
    const table = await appTables.get(field.tableId, {}, passedOn(options));
    const uses = [];
    for (const [app, version] of await liveAndDraftVersions(resources, {}, options)) {
      if (!JSON.stringify(version.definition).includes(fieldId)) continue;
      const { definition, changes, widened } = removeFieldFromApp(version.definition, fieldId);
      uses.push({
        appId: app.id,
        app: app.name,
        slug: app.slug,
        version: String(version.id) === String(app.liveVersionId) ? "live" : "draft",
        versionId: String(version.id),
        definition,
        changes,
        widened
      });
    }
    return { field, table, uses };
  }

  async function fieldImpact(fieldId, options) {
    const { field, table, uses } = await fieldUses(fieldId, options);
    // The table's calculated fields worked out from this one show "—" once it's gone, until their formula changes (D-78).
    const fields = (await registry.loadTables(options)).find((entry) => entry.id === table.id)?.fields ?? [];
    return {
      field: { id: field.id, key: field.key, label: field.label, obsolete: Boolean(field.obsoleteAt) },
      table: { key: table.key, label: table.label },
      calculated: calculatedUsing({ ...table, fields }, field.id).map(({ key, label }) => ({ key, label })),
      uses: uses.map(usedWithScreens)
    };
  }

  /**
   * Removing a field, in one save: the field is marked obsolete (its data is kept), every app that
   * uses it gets a new version without it (drafts are rewritten), and one audit entry says so.
   * Afterwards AnyAPI retires the field, so storage itself refuses writes to it.
   */
  async function removeField(actor, fieldId, options) {
    const result = await appFields.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const { field, table, uses } = await fieldUses(fieldId, txOptions);
      if (field.obsoleteAt) {
        throw new RegistryError(409, `${field.label} has already been removed.`, {
          code: "apps_field_already_removed",
          params: { field: field.label }
        });
      }
      keepOwnerField(field, table); // a personal table's Whose stays (D-145)
      keepLayerField(field, table); // a field a layer keeps stays (D-252)
      await appFields.patch(field.id, { obsoleteAt: new Date().toISOString() }, { ...txOptions, returning: "none" });
      if (table.titleFieldId === field.id) {
        // The next title is a stored text field: titles are looked for in the database.
        const fields = (await registry.loadTables(txOptions)).find((entry) => entry.id === table.id)?.fields ?? [];
        const next = fields.find((entry) => entry.id !== field.id && !entry.obsolete && entry.type === "text" && !isCalculated(entry));
        await appTables.patch(table.id, { titleFieldId: next?.id ?? null }, { ...txOptions, returning: "none" });
      }
      const summary = `Removed ${field.label} (field removed from ${table.label})`;
      // Each live app a new version without it, each draft rewritten: a batch of each, however many apps use it.
      const [live, drafts] = [uses.filter((use) => use.version === "live"), uses.filter((use) => use.version !== "live")];
      const numbers = await addVersions(live.map(({ appId, definition }) => ({ appId, definition })), actor, summary, "removal", txOptions);
      if (drafts.length) await appVersions.patchMany(drafts.map(({ versionId: id, definition }) => ({ id, definition })), { ...txOptions, returning: "none" });
      const affected = uses.map(({ app, version, appId, changes, widened }) =>
        ({ app, version: version === "live" ? numbers.get(String(appId)) : "draft", changes: changes.length, widened: widened.length }));
      await audit({
        actor,
        via: { kind: "schema" },
        tableId: table.id,
        action: "schema",
        changes: { removedField: { id: field.id, key: field.key, label: field.label, table: table.label }, affected }
      }, txOptions);
      return { field: { id: field.id, label: field.label }, table: { id: table.id, label: table.label }, affected };
    });
    try {
      const api = await anyapi.instanceFor(homeIdOf(options), [result.table]);
      await api.resources[result.table.id].retireKnexFields([fieldId]);
    } catch (error) {
      console.error("Apps: retiring a removed field in AnyAPI failed; the registry still refuses writes to it.", error);
    }
    await registry.changed(options);
    return result;
  }

  /** Making an app public is a person's choice; only its published version is ever public. */
  async function setPublic(actor, slugOrId, on, options) {
    return appRows.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      const app = await find(slugOrId, txOptions);
      notAView(app, "be public");
      if (on && app.connectedAccess?.length) throw internalOnly(app);
      if (on) {
        const live = app.liveVersionId ? await appVersions.get(String(app.liveVersionId), {}, { ...txOptions, missing: "skip" }) : null;
        if (!live?.definition?.public?.home) {
          throw new RegistryError(409, "Publish a version with a public screen first: ask the Builder to add one.", {
            code: "apps_public_screen_missing"
          });
        }
      }
      const row = await appRows.patch(app.id, { publicAt: on ? new Date().toISOString() : null, visibility: on ? "public" : "internal" }, txOptions);
      await audit({ actor, via: { kind: "app", appId: app.id }, action: "schema", changes: { publicApp: { on: Boolean(on), name: app.name } } }, txOptions);
      return toApp(row);
    });
  }

  /** The home's look for its apps, and each app's own colour and density (owners and admins set them). */
  const homeTheme = async (options) => (await appThemes.query({ page: { size: 1 } }, passedOn(options))).records[0]?.theme || null;

  async function setHomeTheme(actor, theme, options) {
    const problems = checkTheme(theme);
    if (problems.length) throw new RegistryError(400, problems.join(" "), { code: "apps_theme_invalid", params: { problems } });
    await appThemes.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      await appThemes.createMany([{ theme }], { ...txOptions, onConflict: { keys: ["workspaceId"], action: "merge" }, returning: "none" });
      await audit({ actor, via: { kind: "app" }, action: "schema", changes: { homeTheme: { color: theme.color, mode: theme.mode } } }, txOptions);
    });
    return effectiveTheme(theme);
  }

  async function setAppTheme(actor, slugOrId, override = null, options) {
    const clean =
      override && Object.fromEntries(Object.entries(override).filter(([key, value]) => ["color", "density"].includes(key) && value));
    const home = await homeTheme(options);
    const problems = clean ? checkTheme({ ...clean, mode: home?.mode }, { partial: true }) : [];
    if (problems.length) throw new RegistryError(400, problems.join(" "), { code: "apps_theme_invalid", params: { problems } });
    const app = await find(slugOrId, options);
    await appRows.withTransaction(options, async (txOptions) => {
      await holdHome(txOptions);
      await appRows.patch(app.id, { theme: clean && Object.keys(clean).length ? clean : null }, { ...txOptions, returning: "none" });
      await audit({ actor, via: { kind: "app", appId: app.id }, action: "schema", changes: { appTheme: { name: app.name, ...(clean || {}) } } }, txOptions);
    });
    return appLook(home, { color: app.color, theme: clean });
  }

  /** An app's look: the home's, seeded by the app's own colour (its tile's) unless its look sets one, and its density. */
  const themeOf = async (app, options) => appLook(await homeTheme(options), app);

  /** A task for a bot, run in the background by the bots package (app_jobs, D-15). */
  async function queueTask(task, options) {
    // The job and the notice that wakes a runner on any server commit together (inside a watch's transaction
    // when there is one), so the runner finds the job; without the notice, runners still find it on their next poll.
    const id = await appJobs.withTransaction(options, async (txOptions) => {
      const created = await appJobs.create(
        { ...task, title: String(task.title).slice(0, 200), prompt: String(task.prompt).slice(0, 8000) },
        { ...txOptions, returning: "id" }
      );
      await publishIn(txOptions, "apps-jobs", "all", {});
      return created;
    });
    return String(id);
  }

  return Object.freeze({
    list,
    findApp,
    findApps,
    ...nameReads(appRows),
    createApp,
    get,
    viewsOf,
    notAView,
    botOf,
    queueTask,
    homeTheme,
    // readable-check: allow setter-seam - not a slot: saves the home's look for its apps
    setHomeTheme,
    // readable-check: allow setter-seam - not a slot: saves an app's own colour and density
    setAppTheme,
    themeOf,
    // readable-check: allow setter-seam - not a slot: saves whether an app is public
    setPublic,
    saveDraft,
    // The app's draft scripts (D-139): saved and taken away there, in the caller's transaction.
    scriptDrafts,
    holdHome,
    markTemplate,
    templateApps,
    fork,
    publish,
    restore,
    visitorAccess: visitorAccessOf.visitorAccess,
    narrowVisitorAccess: visitorAccessOf.narrowVisitorAccess,
    versions,
    // readable-check: allow setter-seam - not a slot: saves a person's pinned apps
    setPins,
    addVersion,
    find,
    findPublic,
    builder,
    builderShown: builderShownOf(builder, records),
    appChat,
    // readable-check: allow setter-seam - not a slot: saves which bot is the home's Builder
    setBuilder,
    tablesUsed,
    fieldImpact,
    removeField
  });
}
