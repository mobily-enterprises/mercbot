import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { canShare, canStartFresh, ownCopy } from "./templateCopies.js";
import { CATALOG } from "./tableCatalog.js";

// The ready-made apps (D-35, stage 3), kept as JSON next to the package: tables and fields, the app
// (by names, as the Builder writes it) and optional sample records. Read once; they're data.
const folder = new URL("../../templates/", import.meta.url);
const TEMPLATES = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")))
  .sort((a, b) => a.name.localeCompare(b.name));

const templateNamed = (key) => TEMPLATES.find((template) => template.key === key) || null;

/** A template's version: a short hash of what an app gets from it, its screens and the tables they need (D-130). */
// Scripts join the hash only when a template has some, and the bot it comes with only when it has one (D-148), so a
// template that gains a bot has a new version, which the apps following it take with the bot, and every template
// without them keeps its version.
const templateVersionOf = (template) =>
  createHash("sha256")
    .update(JSON.stringify([
      template.definition,
      template.tables,
      template.uses || [],
      ...(template.scripts ? [template.scripts] : []),
      ...(template.bot ? [{ bot: template.bot }] : [])
    ]))
    .digest("hex")
    .slice(0, 16);

/**
 * A template's scripts (D-141), each saved into the app's draft as the person installing it, its tests run as any
 * script's are (D-139): answers their errors, by script. What they need stays the home's owners' and admins' choice
 * (D-136), which the template's `needs` says: an owner or admin installing it switches on its AI with it (installTemplate).
 */
async function saveScripts(scripts, actor, slug, template, options) {
  const errors = [];
  for (const script of template.scripts || []) {
    const saved = await scripts.save(actor, slug, script, options, { fromTemplate: true });
    errors.push(...saved.errors.map((error) => ({ ...error, path: `scripts.${script.key}${error.path ? `.${error.path}` : ""}` })));
  }
  return errors;
}

/** The current version of the template `key`, or null for a key no template has (D-130). */
export const templateVersionNow = (key) => {
  const template = templateNamed(key);
  return template ? templateVersionOf(template) : null;
};

/** Whether the template `key` needs AI (bots and pictures) switched on for its app to do its work (D-136). */
export const templateNeedsAi = (key) => templateNamed(key)?.needs?.ai === true;

/** What the template `key` is for, in its own words, or "" (the app guide's first line, D-147). */
export const templateDescription = (key) => templateNamed(key)?.description ?? "";

/** The tables a template needs, made or completed with the fields they lack: nothing removed or renamed. */
async function prepareTables({ registry, catalog }, ctx, template) {
  const { options, actor } = ctx;
  // The shared tables it's built on (D-130), with those they link to, made or completed once.
  for (const shared of template.uses || []) await catalog.ensureTable(ctx, shared);
  // A roll-up adds up another table's records (D-140), so roll-ups are added once every table exists.
  const missing = async (table) => {
    const existing = (await registry.loadTables(options)).find((entry) => !entry.obsolete && entry.key === table.key);
    const has = (wanted) => existing?.fields.some((entry) => !entry.obsolete && entry.key === wanted.key);
    return { existing, lacking: table.fields.filter((wanted) => !has(wanted)) };
  };
  for (const table of template.tables) {
    const { existing, lacking } = await missing(table);
    if (!existing) {
      // A table that's each person's own says so (D-145): it's made personal, with its Whose field.
      const made = { key: table.key, fields: table.fields.filter((field) => !field.rollup), ...(table.personal ? { personal: true } : {}) };
      await registry.createTable(actor, made, options);
    } else {
      for (const field of lacking.filter((wanted) => !wanted.rollup)) await registry.addField(actor, table.key, field, options);
    }
  }
  // A roll-up of a roll-up (a course's stars, adding up its lessons' stars) comes after the one it adds up (D-143).
  const rollups = template.tables.flatMap((table) => table.fields.filter((field) => field.rollup).map((field) => ({ table, field })));
  const ofRollup = ({ field }) => rollups.some((other) => other.table.key === field.rollup.from && other.field.key === field.rollup.field);
  for (const { table, field } of [...rollups.filter((entry) => !ofRollup(entry)), ...rollups.filter(ofRollup)]) {
    if ((await missing(table)).lacking.includes(field)) await registry.addField(actor, table.key, field, options);
  }
}

/**
 * Installs a template in a home (D-35): the shared tables it uses come from the catalog (D-130); each of its own
 * tables is reused when the home already has one with that key (adding only the fields it lacks) or made new; the app
 * is created and its screens saved as a draft for a person to preview and publish; sample records are added on request.
 * Nothing is removed or renamed. Returns the app and, if the draft didn't pass the save check
 * (say, an existing field has another type), the errors for the Builder to fix. Sample records
 * that don't fit a table the home already had (say, other choices) are skipped and counted.
 * `ctx` is a gate ctx: `{ options, actor, via }`.
 */
export async function installTemplate(parts, ctx, key, { sample = false, again = false, fresh = false, allowAi = false } = {}) {
  const { registry, apps, gate, catalog, scripts, connected, connectedAccess } = parts;
  const named = templateNamed(key);
  if (!named) throw new AppError(404, `There's no template "${key}".`, { code: "apps_template_missing", params: { key } });
  let template = named;
  const { options, actor } = ctx;
  // A template makes one app in a home, and another only as a copy asked for (`again`, the person, 28 Nov), named apart:
  // "Study copy 2". Both copies use the same tables, so they show the same records.
  const made = (await apps.templateApps(options, template.key)).get(template.key) || [];
  if (made.length && !again) {
    throw new AppError(409, `This home has ${made[0].name} from this template already: open it in Apps, or install another copy.`, {
      code: "apps_template_installed",
      params: { key: template.key, slug: made[0].slug }
    });
  }
  const name = made.length ? `${template.name} copy ${made.length + 1}` : template.name;
  // A copy that starts fresh (`fresh`) has its own tables, named after it; one that doesn't shares the first app's.
  if (made.length && fresh && !canStartFresh(named)) {
    const why = `A copy of ${named.name} can't start fresh: what it keeps is shared with your other apps. Add a copy that shares instead.`;
    throw new AppError(409, why, {
      code: "apps_template_fresh_unavailable",
      params: { key: named.key }
    });
  }
  if (made.length && !fresh && !canShare(named)) {
    const why = `A copy of ${named.name} starts fresh: it does work on its own, which two apps on the same things would each do.`;
    throw new AppError(409, why, { code: "apps_template_share_unavailable", params: { key: named.key } });
  }
  const copy = made.length && fresh ? made.length + 1 : null;
  template = ownCopy(named, copy);
  await prepareTables({ registry, catalog }, ctx, template);
  const app = await apps.createApp(actor, { name, icon: template.glyph || template.icon, color: template.color }, options);
  // Its scripts first: the draft's save check needs the scripts it calls.
  const scriptErrors = await saveScripts(scripts, actor, app.slug, template, options);
  // The bot it comes with (D-144): the home's bot on that library template, made now if the home hasn't one.
  const bot = template.bot ? await connected().appBot(template.bot, options) : null;
  // It remembers its template, so the Builder can tell when the template changes (D-130), and its bot; first, so its
  // draft's app guide says what it's for (D-147).
  await apps.markTemplate(app.id, { key: template.key, version: templateVersionOf(named), botId: bot?.id, copy }, options);
  // Installed by an owner or admin (`allowAi`, the route checks who), an app that needs AI has it switched on, so it does
  // its work from the start (the person, 28 Nov: Study installed without it couldn't read a book); by anyone else, it
  // asks an owner or admin in the app.
  const aiOn = allowAi && named.needs?.ai === true;
  if (aiOn) await connectedAccess.allowConnected(actor, app.id, ["ai"], options);
  const summary = `From the ${template.name} template`;
  const { errors: draftErrors = [] } = await apps.saveDraft(actor, app.slug, template.definition, summary, options, { fromTemplate: true });
  const errors = [...scriptErrors, ...draftErrors];
  let skipped = 0;
  if (sample) {
    const sampleCtx = { ...ctx, via: { kind: "template", template: template.key } };
    // The sample's records as they're made, by table: { row, id }, for the sample's own links.
    const made = new Map();
    for (const [tableKey, rows] of Object.entries(template.sample || {})) {
      made.set(tableKey, []);
      // Row by row through the gate, so each sample row gets every record's checks and a refused one is skipped, with
      // the rows that link to it.
      for (const row of rows) {
        const values = sampleLinks(row, made);
        const record = values && await gate.create(sampleCtx, tableKey, values).catch((error) => {
          if (!(Number.isInteger(error?.statusCode) && error.statusCode < 500)) throw error;
          return null;
        });
        if (record) made.get(tableKey).push({ row, id: record.id });
        else skipped += 1;
      }
    }
  }
  return { app, errors, skipped, aiOn };
}

/**
 * The template an app came from: the one it recorded, or, for an app made before apps recorded it, the template of the
 * same name (a guess the Builder checks with the person). Null when none.
 */
function templateOfApp(app) {
  const recorded = app.templateKey ? templateNamed(app.templateKey) : null;
  if (recorded) return { template: recorded, by: "recorded" };
  const named = TEMPLATES.find((template) => template.name.toLowerCase() === String(app.name || "").trim().toLowerCase());
  return named ? { template: named, by: "name" } : null;
}

/**
 * The home's apps made from a ready-made template, and whether each is up to date with it (D-130): "up to date", "an
 * update is ready" (the template changed since the app was made or last updated from it), or "can't tell" (an app made
 * before apps recorded their template, matched by its name).
 * @param {{ apps: object }} parts
 * @param {object} options the call's
 */
export async function templateStatus({ apps }, options) {
  const { apps: list } = await apps.list({ withPins: false, kind: "app" }, options);
  return list.flatMap((app) => {
    const found = templateOfApp(app);
    if (!found) return [];
    const latest = templateVersionOf(found.template);
    const state = found.by === "name" || !app.templateVersion ? "can't tell" : app.templateVersion === latest ? "up to date" : "an update is ready";
    const published = Boolean(app.liveVersionId);
    return [{ app: app.slug, name: app.name, template: found.template.key, matchedBy: found.by, state, published }];
  });
}

/**
 * Brings an app up to its template's latest version as a draft (D-130): the tables the template needs are made or
 * completed (nothing removed or renamed), the template's screens become the app's draft, and the app notes the
 * version. The live app keeps working until a person publishes. Answers the app, the draft's save errors, and the
 * screens the app had (its draft, else live), by names, so the Builder can carry over the person's own changes.
 * @param {object} parts registry, apps, catalog
 * @param {{ actor: object, options: object }} ctx a gate ctx
 * @param {string} slugOrId the app
 */
export async function updateFromTemplate({ registry, apps, catalog, scripts, connected }, ctx, slugOrId) {
  const { options, actor } = ctx;
  const before = await apps.get(slugOrId, { version: "draft" }, options);
  const found = templateOfApp(before.app);
  if (!found) {
    throw new AppError(409, `${before.app.name} wasn't made from a ready-made template.`, {
      code: "apps_template_unknown",
      params: { app: before.app.slug }
    });
  }
  // A copy that started fresh is brought up on its own tables.
  const template = ownCopy(found.template, before.app.templateCopy);
  await prepareTables({ registry, catalog }, ctx, template);
  const scriptErrors = await saveScripts(scripts, actor, before.app.slug, template, options);
  const summary = `Updated from the ${template.name} template`;
  const { errors: draftErrors = [] } = await apps.saveDraft(actor, before.app.slug, template.definition, summary, options, {
    fromTemplate: true
  });
  const errors = [...scriptErrors, ...draftErrors];
  // The bot it comes with (D-144), for an app made before its template brought one: the home's, made if it has none.
  // Its home is told once, in its Activity, as the app takes it ("Budget now comes with Nest Egg", D-148).
  const bot = found.template.bot && !before.app.botId && connected ? await connected().appBot(found.template.bot, options) : null;
  const cameWith = bot ? { actor, app: before.app.name, bot } : null;
  const marked = { key: template.key, version: templateVersionOf(found.template), botId: bot?.id, cameWith };
  await apps.markTemplate(before.app.id, marked, options);
  return { app: before.app, template: template.key, errors, previous: before.definition };
}

/**
 * What bringing an app up to its template would change, changing nothing (D-162): the Builder explains it to the person
 * before anything is applied. Compares the app as it is (its draft, else live) with the template's latest version:
 * screens and scripts the update adds, removes or changes, with the app's and the template's versions of each changed
 * one, and the tables and fields it would add (never removed), its shared tables' too. A fork's own changes show among the changed parts.
 * @param {object} parts registry, apps, scripts
 * @param {object} options the call's
 * @param {string} slugOrId the app
 */
export async function compareWithTemplate({ registry, apps, scripts }, options, slugOrId) {
  const now = await apps.get(slugOrId, { version: "draft" }, options);
  const found = templateOfApp(now.app);
  if (!found) {
    throw new AppError(409, `${now.app.name} wasn't made from a ready-made template.`, {
      code: "apps_template_unknown",
      params: { app: now.app.slug }
    });
  }
  const template = ownCopy(found.template, now.app.templateCopy);
  // Stored definitions come back with their keys in the database's order, so parts are compared by content alone.
  const canonical = (value) => (Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value);
  const same = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
  const parts = (mine, theirs) => {
    const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])];
    return {
      added: keys.filter((key) => !(key in mine) && key in theirs),
      removed: keys.filter((key) => key in mine && !(key in theirs)),
      changed: keys
        .filter((key) => key in mine && key in theirs && !same(mine[key], theirs[key]))
        .map((key) => ({ key, yours: mine[key], template: theirs[key] }))
    };
  };
  const screens = parts(now.definition?.screens || {}, template.definition.screens || {});
  const tables = await registry.loadTables(options);
  const { scripts: saved } = await scripts.list(now.app.slug, { runs: 0 }, options);
  // A script's settings as saving keeps them: its defaults filled in (a job's time zone) and its table named by key,
  // without the label shown beside it, so a script as its template made it compares equal.
  const keyOf = (id) => tables.find((table) => table.id === id)?.key ?? id;
  const tableByKey = (settings) => {
    if (!settings || typeof settings !== "object") return settings;
    const { tableLabel: _label, ...rest } = settings;
    if (rest.table) rest.table = keyOf(rest.table);
    if (rest.watch?.table) {
      const { tableLabel: _watchLabel, ...watch } = rest.watch;
      rest.watch = { ...watch, table: keyOf(watch.table) };
    }
    return rest;
  };
  const asSaved = (script) => {
    const checked = scripts.checkScript(script, tables);
    return checked.errors.length ? script.settings : checked.settings;
  };
  const scriptOf = (script, settings) => ({
    kind: script.kind,
    summary: script.summary,
    settings: tableByKey(settings),
    code: script.code
  });
  const scriptChanges = parts(
    Object.fromEntries(saved.map((script) => [script.key, scriptOf(script, script.settings)])),
    Object.fromEntries((template.scripts || []).map((script) => [script.key, scriptOf(script, asSaved(script))]))
  );
  const newTables = [];
  const newFields = [];
  // The shared tables it's built on (D-130) are completed by an update too, as its own are.
  const shared = (template.uses || []).map((key) => CATALOG.get(key)).filter(Boolean);
  for (const table of [...shared, ...template.tables]) {
    const existing = tables.find((entry) => !entry.obsolete && entry.key === table.key);
    if (!existing) {
      newTables.push(table.key);
      continue;
    }
    const lacking = table.fields.filter((wanted) => !existing.fields.some((field) => !field.obsolete && field.key === wanted.key));
    if (lacking.length) {
      newFields.push({ table: table.key, fields: lacking.map((field) => ({ key: field.key, type: field.type, label: field.label })) });
    }
  }
  return {
    app: now.app.slug,
    name: now.app.name,
    template: template.key,
    forked: Boolean(now.app.forked),
    upToDate: now.app.templateVersion === templateVersionOf(found.template),
    screens,
    scripts: scriptChanges,
    newTables,
    newFields,
    otherSettingsChange: !same({ ...now.definition, screens: undefined }, { ...template.definition, screens: undefined })
  };
}

/**
 * A sample row's values with its links to the sample's own records made: a link names one by its table, made earlier in
 * the sample, and its values, as `{ "sample": "contacts", "name": "Ana Ruiz" }`, and gets the id it was given. Null when
 * that record wasn't made (it didn't fit the home's table), so the row is skipped too.
 */
function sampleLinks(row, made) {
  const values = { ...row };
  for (const [key, value] of Object.entries(row)) {
    if (!value || typeof value !== "object" || typeof value.sample !== "string") continue;
    const { sample: tableKey, ...match } = value;
    const found = (made.get(tableKey) || []).find((entry) => Object.entries(match).every(([field, wanted]) => entry.row[field] === wanted));
    if (!found) return null;
    values[key] = found.id;
  }
  return values;
}

/** What a template does, for its card: line items, a board, a calendar, a timeline, a public page, sending, private details. */
function abilitiesOf(definition, tables = []) {
  const parts = JSON.stringify(definition.screens || {});
  const has = (type) => parts.includes(`"type":"${type}"`);
  return [
    ...(has("lines") ? ["lines"] : []),
    ...(has("board") ? ["board"] : []),
    ...(has("calendar") ? ["calendar"] : []),
    ...(has("timeline") ? ["timeline"] : []),
    ...(definition.public ? ["public"] : []),
    ...(parts.includes('"onSubmit"') ? ["sends"] : []),
    // A table meant to be made private (D-138), such as staff records' salaries: its key ends in _private.
    ...(tables.some((table) => table.key.endsWith("_private")) ? ["private"] : [])
  ];
}

/** What the Templates tab shows of each: its picture, the kinds of use it serves and what it needs switched on. */
export const templateSummaries = () => TEMPLATES.map((template) => ({
  key: template.key,
  name: template.name,
  icon: template.glyph || template.icon,
  color: template.color,
  audiences: template.audiences || [],
  abilities: abilitiesOf(template.definition, template.tables),
  needs: template.needs?.words || null,
  description: template.description,
  // The library bot it comes with (D-148), by its slug, or null: a home gets it with the app, once.
  bot: template.bot || null,
  // Its own things in plain words, for asking whether a copy shares them: "courses", "invoice lines" (study_courses…).
  things: template.tables
    .filter((table) => !CATALOG.has(table.key))
    .map((table) => table.key.replace(new RegExp(`^${template.key}_`, "u"), "").replaceAll("_", " ")),
  // Whether a copy of it can start fresh, with its own things (templateCopies.js).
  fresh: canStartFresh(template),
  // Whether a copy of it can share the first app's things (templateCopies.js).
  share: canShare(template),
  screens: Object.keys(template.definition.screens).length,
  tables: [...(template.uses || []), ...template.tables.map((table) => table.key)],
  public: Boolean(template.definition.public),
  sample: Object.values(template.sample || {}).some((rows) => rows.length)
}));

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ TEMPLATES, templateVersionOf });
