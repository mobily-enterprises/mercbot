import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { canShare, canStartFresh, ownCopy } from "./templateCopies.js";
import { CATALOG } from "./tableCatalog.js";
import { humanize } from "./registry.js";
import { OWNER_KEY, accessOf, isManagerRole, isPersonal } from "../shared/tableAccess.js";
import { LOOKUP_DEPTH } from "../shared/lookups.js";
import { homeShapes, pendingUpgrades, stepWords, upgradeIds, upgradesProblems } from "./dataUpgrades.js";
import { actingPerson } from "./tableGuard.js";
import { isRefusal } from "./validate.js";
import { daysBetween, movedSample } from "./sampleDays.js";
import { bringTableRules } from "./templateRules.js";
import { decorations } from "./fieldDecorations.js";

// The ready-made apps (D-35, stage 3), kept as JSON next to the package: tables and fields, the app
// (by names, as the Builder writes it) and optional sample records. Read once; they're data.
const folder = new URL("../../templates/", import.meta.url);
const TEMPLATES = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")))
  .sort((a, b) => a.name.localeCompare(b.name));
/**
 * The library bots a template comes with, by slug, in order (D-148, D-297): its `bots`, or its one `bot`, or none. The
 * first is its app's own bot, the one answering in the app (D-147); the others join the home with it.
 * @param {{ bot?: string, bots?: string[] }} template
 * @returns {string[]}
 */
export const botsOf = (template) => (Array.isArray(template?.bots) ? template.bots : template?.bot ? [template.bot] : []);

/** What's wrong with how a template names its bots (D-297): `bot`, a slug, or `bots`, distinct slugs; never both. */
export function botsProblems(template) {
  const slug = (value) => typeof value === "string" && value.trim() !== "";
  if (template.bot !== undefined && template.bots !== undefined) return ["it names its bots twice, as bot and bots: one of them"];
  if (template.bot !== undefined && !slug(template.bot)) return ["its bot is a library bot's slug"];
  if (template.bots === undefined) return [];
  const { bots } = template;
  if (!Array.isArray(bots) || !bots.length || !bots.every(slug)) return ["its bots are a list of library bots' slugs"];
  return new Set(bots).size === bots.length ? [] : ["its bots name a bot twice"];
}

// A template's upgrades (D-169) and its bots (D-297) are checked as the server starts: a bad one stops it, naming the problem.
const upgradeProblems = TEMPLATES.flatMap((template) => [
  ...upgradesProblems(template),
  ...botsProblems(template).map((problem) => `${template.key}: ${problem}`)
]);
if (upgradeProblems.length) throw new Error(`The app templates' upgrades aren't sound: ${upgradeProblems.join(" ")}`);

/** The ready-made app of `key` as this server has it now, the repository's newer one in place (D-216), or null. */
export const templateNamed = (key) => TEMPLATES.find((template) => template.key === key) || null;

/** The apps that ship with Mercbot, as read at start; the repository's newer ones take their place one by one (D-216). */
export const BUNDLED_TEMPLATES = Object.freeze([...TEMPLATES]);

/**
 * Takes `template` in place of the ready-made app of its key, or as a new one (D-216, amended): every reader here sees it
 * at its next use. Its upgrades are checked first, as at start: one with a bad upgrade changes nothing.
 * @param {object} template
 */
export function useTemplate(template) {
  const problems = [...upgradesProblems(template), ...botsProblems(template)];
  if (problems.length) throw new Error(`The app ${template.key}'s upgrades or bots aren't sound: ${problems.join(" ")}`);
  const at = TEMPLATES.findIndex((entry) => entry.key === template.key);
  if (at >= 0) {
    TEMPLATES.splice(at, 1, template);
  } else {
    TEMPLATES.push(template);
    TEMPLATES.sort((a, b) => a.name.localeCompare(b.name));
  }
}

/** A template's version: a short hash of what an app gets from it, its screens and the tables they need (D-130). */
// Scripts join the hash only when a template has some, and the bot it comes with only when it has one (D-148), so a
// template that gains a bot has a new version, which the apps following it take with the bot, and every template
// without them keeps its version. One bot is hashed as `bot` however it's written, so a single-bot template keeps its
// version; several (D-297) as their list, so a template that gains a second bot has a new version.
const botsPart = (bots) => (bots.length === 1 ? [{ bot: bots[0] }] : bots.length ? [{ bots }] : []);
const hashOf = (template) =>
  createHash("sha256")
    .update(JSON.stringify([
      template.definition,
      template.tables,
      template.uses || [],
      ...(template.scripts ? [template.scripts] : []),
      ...botsPart(botsOf(template)),
      // Its upgrades only when it has some (D-169), so every template without them keeps its version.
      ...(template.upgrades?.length ? [{ upgrades: upgradeIds(template) }] : [])
    ]))
    .digest("hex")
    .slice(0, 16);

// Each template's version, worked out once (a hash of its whole JSON, up to hundreds of KB): the Apps list asks it for
// every app made from a template, on each page that opens. Kept with the template object, for as long as the parts the
// hash reads are the same objects: a template's parts are data, replaced and never changed inside (another catalogue,
// useTemplate, brings a new template; a template given a new definition, tables, scripts or upgrades is hashed again).
const versions = new WeakMap();
const partsOf = (template) =>
  [template.definition, template.tables, template.uses, template.scripts, template.bot, template.bots, template.upgrades];
export const templateVersionOf = (template) => {
  const parts = partsOf(template);
  const known = versions.get(template);
  if (known && known.parts.every((part, index) => part === parts[index])) return known.version;
  const version = hashOf(template);
  versions.set(template, { parts, version });
  return version;
};

/**
 * A template's scripts (D-141), each saved into the app's draft as the person installing it, its tests run as any
 * script's are (D-139); one the app's draft has already, exactly as the template has it, is kept as it is, untested and
 * unsaved (an update saves only the scripts its template changed). Answers their errors, by script, and whether any
 * was saved (`saved`). What they need stays the home's owners' and admins' choice (D-136), which the template's `needs`
 * says: an owner or admin installing it switches on its AI and its jobs' notices with it (installTemplate).
 */
async function saveScripts(scripts, actor, slug, template, options) {
  const errors = [];
  const list = template.scripts || [];
  if (!list.length) return { errors, saved: false };
  // Saved together: the app, its home and its draft read once for them all, however many the template has.
  const answers = await scripts.saveAll(actor, slug, list, options, { fromTemplate: true });
  list.forEach((script, index) => {
    errors.push(...answers[index].errors.map((error) => ({ ...error, path: `scripts.${script.key}${error.path ? `.${error.path}` : ""}` })));
  });
  return { errors, saved: answers.some((answer) => !answer.unchanged && !answer.errors.length) };
}

/**
 * The scripts an app has that its template no longer does, taken away in its draft by the template's update (the
 * templates review, 5 Dec): an app following its template has only its template's scripts, so an old version's job (the
 * old Calendar's own sync) never runs beside the new one's. Taken away as the template's, so the app isn't made a fork.
 */
async function removeDroppedScripts(scripts, actor, slug, template, options) {
  const kept = new Set((template.scripts || []).map((script) => script.key));
  const { scripts: saved } = await scripts.list(slug, { runs: 0 }, options);
  const dropped = saved.filter((script) => !kept.has(script.key) && script.draft !== "removed");
  for (const script of dropped) await scripts.remove(actor, slug, script.key, options, { fromTemplate: true });
  return dropped.length;
}

/** The current version of the template `key`, or null for a key no template has (D-130). */
export const templateVersionNow = (key) => {
  const template = templateNamed(key);
  return template ? templateVersionOf(template) : null;
};

/** Whether the template `key` needs AI (bots and pictures) switched on for its app to do its work (D-136). */
export const templateNeedsAi = (key) => templateNamed(key)?.needs?.ai === true;

/** Whether any form of a definition's screens (`node`, walked) sends a notice when its record is added (`onSubmit`). */
const formsNotify = (node) => {
  if (Array.isArray(node)) return node.some(formsNotify);
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node.onSubmit) && node.onSubmit.some((send) => send?.notify)) return true;
  return Object.values(node).some(formsNotify);
};

/**
 * Whether an owner or admin installing `template` switches its notices on with it (D-309): its own jobs notify the
 * home's members (`notify.member`) and none of its forms sends a notice, as the app has one switch for both and a form's
 * goes at a visitor's say-so. Email, which reaches people outside the home, is never switched on by an install.
 */
export const noticesOnInstall = (template) =>
  (template.scripts || []).some((script) => script.kind === "job" && /\bnotify\.member\s*\(/u.test(String(script.code || ""))) &&
  !formsNotify(template.definition);

/** What the template `key` is for, in its own words, or "" (the app guide's first line, D-147). */
export const templateDescription = (key) => templateNamed(key)?.description ?? "";

/**
 * The tables a template needs, made or completed with the fields they lack, and the table rules the home's records keep
 * (bringTableRules): nothing removed or renamed. Answers the words of each table rule left out of the home.
 */
async function prepareTables({ registry, catalog, anyapi }, ctx, template) {
  const { options, actor } = ctx;
  // The shared tables it's built on (D-130), with those they link to, made or completed once.
  for (const shared of template.uses || []) await catalog.ensureTable(ctx, shared);
  // A roll-up adds up another table's records (D-140), so roll-ups are added once every table exists.
  // The home's live tables, read once and kept up to date with what's made here: a table made or a field added changes
  // only that table, so the whole home isn't read again after each change to see what the next one lacks.
  const live = (await registry.loadTables(options)).filter((entry) => !entry.obsolete);
  // What a table is made with, or completed with first: every field but its roll-ups and lookups, which come after.
  const stored = (field) => !field.rollup && field.type !== "lookup";
  const known = new Map(live.map((entry) => [entry.key, { ...entry, fields: [...entry.fields] }]));
  const missing = (table) => {
    const existing = known.get(table.key);
    const has = (wanted) => existing?.fields.some((entry) => !entry.obsolete && entry.key === wanted.key);
    return { existing, lacking: table.fields.filter((wanted) => !has(wanted)) };
  };
  // A table's lacking fields are added together, in one change (registry.js addFields), however many.
  const addFields = async (key, fields) => {
    if (fields.length) known.get(key).fields.push(...(await registry.addFields(actor, key, fields, options)));
  };
  const decorated = [];
  for (const table of template.tables) {
    const { existing, lacking } = missing(table);
    if (!existing) {
      // A table that's each person's own says so (D-145): it's made personal, with its Whose field; one that repeats, with
      // its repeat and Previous field (D-334); one with checks across its fields or fields unique together (D-334), with them.
      const made = {
        key: table.key,
        fields: table.fields.filter(stored),
        ...(table.personal ? { personal: true } : {}),
        // Kept to the home's owners and admins from the start, when the template says so (D-138, amended 2026-12-23).
        ...(table.access ? { access: table.access } : {}),
        ...(table.checks ? { checks: table.checks } : {}),
        ...(table.repeat ? { repeat: table.repeat } : {}),
        ...(table.unique ? { unique: table.unique } : {})
      };
      if (table.noOverlap) made.noOverlap = table.noOverlap; // its ranges that may not overlap, by names (D-334)
      const created = await registry.createTable(actor, made, options);
      known.set(created.key, { ...created, fields: [...created.fields] });
    } else {
      // A table everyone shared that its template now makes each person's own gets its Whose field, empty and not yet
      // its owner field: the template's own upgrade gives each record its person and makes it so (dataUpgrades.js own).
      const whose = existing.fields.some((field) => !field.obsolete && (field.key === OWNER_KEY || field.options?.owner === true));
      await addFields(table.key, [...lacking.filter(stored), ...(table.personal && !whose ? [{ key: OWNER_KEY, type: "person", label: "Whose" }] : [])]);
      // The fields it had take the template's new looks, default, reminder and moves, where they have none (decorations).
      for (const wanted of table.fields) {
        const field = existing.fields.find((entry) => !entry.obsolete && entry.key === wanted.key);
        const given = field && decorations(wanted, field, known.get(table.key).fields);
        if (given) decorated.push({ fieldId: field.id, input: given });
      }
    }
  }
  // Every table's in one change, however many fields: the home's tables are read and the change told once.
  await registry.changeManyChecks(actor, decorated, options);
  // A roll-up of a roll-up (a course's stars, adding up its lessons' stars) comes after the one it adds up (D-143): the
  // roll-ups of other fields first, then those of roll-ups, each a table's lacking ones together, in one change.
  const rollups = template.tables.flatMap((table) => table.fields.filter((field) => field.rollup).map((field) => ({ table, field })));
  const ofRollup = ({ field }) => rollups.some((other) => other.table.key === field.rollup.from && other.field.key === field.rollup.field);
  for (const wave of [rollups.filter((entry) => !ofRollup(entry)), rollups.filter(ofRollup)]) {
    for (const table of template.tables) {
      const { lacking } = missing(table);
      const adding = wave.filter((entry) => entry.table === table && lacking.includes(entry.field));
      await addFields(table.key, adding.map((entry) => entry.field));
    }
  }
  // A lookup (D-334) reads through a link to another table's field, so lookups come last: those of stored fields
  // first, then each wave of lookups of the lookups added before it, at most as many as the links a lookup reads through;
  // the last adds whatever is left, which the registry refuses in words when it shows nothing there is.
  const lookups = template.tables.flatMap((table) => table.fields.filter((field) => field.type === "lookup").map((field) => ({ table, field })));
  for (let wave = 0; wave < LOOKUP_DEPTH && lookups.some((entry) => missing(entry.table).lacking.includes(entry.field)); wave += 1) {
    for (const table of template.tables) {
      const { existing, lacking } = missing(table);
      const shown = (entry) => {
        const link = existing.fields.find((field) => !field.obsolete && field.key === entry.field.link);
        const target = [...known.values()].find((each) => each.id === link?.options?.target);
        return target?.fields.some((field) => !field.obsolete && field.key === entry.field.field);
      };
      const ready = (entry) => wave === LOOKUP_DEPTH - 1 || shown(entry);
      const adding = lookups.filter((entry) => entry.table === table && lacking.includes(entry.field) && ready(entry));
      await addFields(table.key, adding.map((entry) => entry.field));
    }
  }
  // The table rules of the tables the home had, once every field is there: each the home's records keep (D-169's
  // amendment of 2026-12-22), the others named.
  const had = template.tables.filter((table) => live.some((entry) => entry.key === table.key));
  const now = had.length ? await registry.loadTables(options) : [];
  const left = [];
  for (const table of had) {
    const home = now.find((entry) => !entry.obsolete && entry.key === table.key);
    if (home) left.push(...(await bringTableRules({ registry, anyapi }, ctx, table, home)));
  }
  return left;
}

// A table a template keeps to the home's owners and admins (`access: "managers"`, D-138 amended 2026-12-23) is noted
// on its app once the home has it so, among the app's upgrades as `access:<table>`: an older home's table, made open
// before its template said so, takes the template's access with the first update an owner or admin takes (`narrow`),
// and never again once noted, so a table an owner or admin opens up afterwards stays as they chose. A member's install
// or update narrows nothing, and notes only what it made so.
const accessMark = (table) => `access:${table.key}`;

/**
 * The template's managers-only tables noted on the app (`marks`, its new upgrade list's additions) and those narrowed
 * now (`narrowed`, keys). With `narrow`, an owner's or admin's open table (everyone reads it) is kept to owners and
 * admins, audited as a choice of access is, in `txOptions` (the update's transaction).
 * @param {object} parts registry, roleOf
 * @param {object} ctx a gate ctx
 * @param {object} template the template (its own copy)
 * @param {string[]} done the app's upgrades noted already
 * @param {{ narrow?: boolean, txOptions?: object }} [how]
 */
async function templateAccess({ registry, roleOf }, ctx, template, done = [], { narrow = false, txOptions = ctx.options } = {}) {
  const due = template.tables.filter((table) => table.access === "managers" && !done.includes(accessMark(table)));
  if (!due.length) return { marks: [], narrowed: [] };
  const person = actingPerson(ctx);
  const manages = narrow && person ? isManagerRole(await roleOf(person, ctx.options)) : false;
  const tables = await registry.loadTables(txOptions);
  const marks = [];
  const narrowed = [];
  for (const table of due) {
    const home = tables.find((entry) => !entry.obsolete && entry.key === table.key);
    if (!home) continue;
    const open = accessOf(home).read === "everyone";
    if (open && manages) {
      await registry.chooseAccess(ctx.actor, home.key, { read: "managers", change: "managers" }, txOptions);
      narrowed.push(home.key);
    }
    if (!open || manages) marks.push(accessMark(table));
  }
  return { marks, narrowed };
}

/**
 * Installs a template in a home (D-35): the shared tables it uses come from the catalog (D-130); each of its own
 * tables is reused when the home already has one with that key (adding only the fields it lacks) or made new; the app
 * is created and its screens saved as a draft for a person to preview and publish; sample records are added on request.
 * Nothing is removed or renamed. One that would make tables everyone shares each person's own is an owner's or admin's
 * (403 apps_upgrade_forbidden, before anything changes). Returns the app and, if the draft didn't pass the save check
 * (say, an existing field has another type), the errors for the Builder to fix. Sample records
 * that don't fit a table the home already had (say, other choices) are skipped and counted.
 * `ctx` is a gate ctx: `{ options, actor, via }`.
 */
export async function installTemplate(parts, ctx, key, settings = {}) {
  const { sample = false, again = false, fresh = false, allowAi = false, allowNotices = false } = settings;
  const { registry, apps, gate, catalog, scripts, connected, connectedAccess, roleOf, today, anyapi } = parts;
  // The sample is made-up records showing the app at work: they stay the home's own, never sent to a linked calendar or
  // address book chosen for the home's new events or contacts (D-253), so its gate is the one past that write-through.
  const sampleGate = parts.sampleGate ?? gate;
  const named = templateNamed(key);
  if (!named) throw new AppError(404, `There's no template "${key}".`, { code: "apps_template_missing", params: { key } });
  const { options, actor } = ctx;
  // A template makes one app in a home, and another only as a copy asked for (`again`, the person, 28 Nov), named apart:
  // "Study copy 2". Both copies use the same tables, so they show the same records.
  const made = (await apps.templateApps(options, named.key)).get(named.key) || [];
  if (made.length && !again) {
    throw new AppError(409, `This home has ${made[0].name} from this template already: open it in BotApp Center, or install another copy.`, {
      code: "apps_template_installed",
      params: { key: named.key, slug: made[0].slug }
    });
  }
  const name = made.length ? `${named.name} copy ${made.length + 1}` : named.name;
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
  const template = ownCopy(named, copy);
  // A table the home has already, everyone's, that the template makes each person's own (an app removed and installed
  // again, or a copy sharing an app's tables before its update): made so now, as the update would (dataUpgrades.js own).
  // That gives the whole home's records out, so only an owner or admin installs it then, as only they run an update's
  // upgrades (D-169), refused before any table changes; an install that moves nobody's records stays any member's.
  const tables = await registry.loadTables(options);
  const everyones = (table) => tables.some((entry) => !entry.obsolete && entry.key === table.key && !isPersonal(entry));
  const shared = template.tables.filter((table) => table.personal && everyones(table));
  if (shared.length) {
    await mustManage(roleOf, ctx, `Installing ${named.name} makes records everyone in the home shares each person's own, so only the home's owners and admins can install it here: ask one of them to.`);
  }
  const rulesLeftOut = await prepareTables({ registry, catalog, anyapi }, ctx, template);
  if (shared.length) {
    await gate.upgrade({ ...ctx, via: { kind: "upgrade", template: template.key } }, shared.map((table) => ({ own: { table: table.key } })));
  }
  const app = await apps.createApp(actor, { name, icon: template.glyph || template.icon, color: template.color }, options);
  // Its scripts first: the draft's save check needs the scripts it calls.
  const { errors: scriptErrors } = await saveScripts(scripts, actor, app.slug, template, options);
  // The bots it comes with (D-144, D-297): the home's bot on each library template, made now if the home hasn't one; the
  // first is the app's own.
  const bots = [];
  for (const slug of botsOf(template)) bots.push(await connected().appBot(slug, options));
  const bot = bots[0] || null;
  // It remembers its template, so the Builder can tell when the template changes (D-130), and its bot; first, so its
  // draft's app guide says what it's for (D-147).
  // Installed after its upgrades (D-169), it never needs them: its data starts as the version it gets.
  // The tables it keeps to owners and admins that the home has so are noted, so no update narrows them again.
  const { marks } = await templateAccess({ registry, roleOf }, ctx, template);
  const marked = { key: template.key, version: templateVersionOf(named), botId: bot?.id, copy, upgrades: [...upgradeIds(named), ...marks] };
  await apps.markTemplate(app.id, marked, options);
  // Installed by an owner or admin (`allowAi`, the route checks who), an app that needs AI has it switched on, so it does
  // its work from the start (the person, 28 Nov: Study installed without it couldn't read a book); by anyone else, it
  // asks an owner or admin in the app.
  const aiOn = allowAi && named.needs?.ai === true;
  if (aiOn) await connectedAccess.allowConnected(actor, app.id, ["ai"], options);
  // Likewise its jobs' notices to the home's members (D-309, the owner, 2026-12-18: so they arrive), as
  // the Logic tab's switch sets them, audited the same: email off, the standard daily limit. Anyone else's install, and
  // an update, leaves what the app sends as it was.
  const noticesOn = allowNotices && noticesOnInstall(template);
  if (noticesOn) await scripts.sending.choose(actor, app, { notify: true }, options);
  const summary = `From the ready-made app ${template.name}`;
  const { errors: draftErrors = [] } = await apps.saveDraft(actor, app.slug, template.definition, summary, options, { fromTemplate: true });
  const errors = [...scriptErrors, ...draftErrors];
  let skipped = 0;
  if (sample) {
    const sampleCtx = { ...ctx, via: { kind: "template", template: template.key } };
    // The sample's records as they're made, by table: { row, id }, for the sample's own links.
    const made = new Map();
    // Written for its sampleDay, the sample's dates move on to the home's today, by as many whole days, before its links.
    const days = template.sampleDay ? daysBetween(template.sampleDay, await today(options)) : 0;
    const sampleRows = movedSample(template.sample || {}, days ? await registry.loadTables(options) : [], days);
    for (const [tableKey, rows] of Object.entries(sampleRows)) {
      made.set(tableKey, []);
      // Row by row through the gate, so each sample row gets every record's checks and a refused one is skipped, with
      // the rows that link to it.
      for (const row of rows) {
        const values = sampleLinks(row, made);
        const record = values && await sampleGate.create(sampleCtx, tableKey, values).catch((error) => {
          if (!isRefusal(error)) throw error;
          return null;
        });
        if (record) made.get(tableKey).push({ row, id: record.id });
        else skipped += 1;
      }
    }
  }
  // The bots it came with, by name, so the page says so rather than adding them without a word: `bot`, the app's own.
  const came = bots.filter(Boolean).map((each) => ({ id: String(each.id), name: each.name }));
  return { app, errors, skipped, aiOn, noticesOn, bot: came[0] || null, bots: came, rulesLeftOut };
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

/** An update whose draft or scripts don't pass their checks, thrown in a strict update so nothing of it stays (D-169). */
export class UpdateDoesntFit extends AppError {
  constructor(errors) {
    super(409, errors[0]?.message || "The update doesn't fit this home as it is.", { code: "apps_template_update_unfit", params: { errors: errors.slice(0, 20) } });
    this.errors = errors;
  }
}

/**
 * An upgrade that failed, so the update didn't go through (D-169): the app, the upgrade (its id and note), the step that
 * failed and why, and what came before it, in words for the person and the Builder.
 */
function upgradeFailed(app, upgrade, error, ran) {
  const { step = null, what = null, why = error?.message || String(error), done = [] } = error?.params || {};
  const at = step ? ` at step ${step} (${what})` : "";
  return new AppError(409, `${app.name}'s update couldn't bring its data along, so nothing changed: its upgrade "${upgrade.id}" (${upgrade.note}) stopped${at}: ${why}`, {
    code: "apps_template_upgrade_failed",
    params: { app: app.slug, name: app.name, upgrade: upgrade.id, note: upgrade.note, step, what, why, done, ran }
  });
}

/**
 * Refuses (403 apps_upgrade_forbidden, `message`) a ctx whose person isn't an owner or admin of the home: moving the whole
 * home's records with an app's upgrades is theirs (D-169), whether by Has updates, the Builder's update or by hand. The
 * person is the call's (the one a bot works for), never its input; a call naming nobody is refused.
 * @param {(userId: string, options: object) => Promise<string | null>} roleOf
 * @param {object} ctx a gate ctx
 * @param {string} message
 */
async function mustManage(roleOf, ctx, message) {
  const person = actingPerson(ctx);
  const role = person ? await roleOf(person, ctx.options) : null;
  if (!["owner", "admin"].includes(role)) throw new AppError(403, message, { code: "apps_upgrade_forbidden" });
}

/**
 * Brings an app up to its template's latest version as a draft (D-130): the tables the template needs are made or
 * completed (nothing removed or renamed), the upgrades it hasn't run move its records (D-169), the template's screens
 * and scripts become the app's draft, and the app notes the version and the upgrades. The live app keeps working until
 * a person publishes. Answers the app, the draft's save errors, the screens the app had (its draft, else live), by
 * names, so the Builder can carry over the person's own changes, and what each upgrade did.
 *
 * All or nothing (D-169). A table's or field's making can't join a transaction: AnyAPI gives it its slots in a
 * transaction of its own, and every later read of the home's tables (the registry's cache) is outside the caller's.
 * So they're made first, each as it always was: only ever added, never a record changed, and found there by the next
 * try. Then one transaction holds the rest: first (`first`, Has updates' claim of the app, D-162) what must still hold,
 * the upgrades, each recorded as it's run, the scripts, the draft, the version, and (`then`, Has updates' publishing)
 * what follows. The new version's tests run before it ends, when it changes what they run on (D-175, amended). Any failure
 * rolls it all back, the records and the app exactly as they were: an upgrade that fails throws apps_template_upgrade_failed,
 * naming it, its step and why; with `strict`, a draft or script that doesn't pass, or a test that fails, throws UpdateDoesntFit.
 * The bot it comes with is made before, as its making locks the home, which the transaction holds shared, first, before its
 * upgrades and scripts lock any of the home's rows (D-130's holdHome, the order a delete of the home takes them).
 * An update with upgrades to run moves the whole home's records, so only an owner or admin takes it (403
 * apps_upgrade_forbidden, before anything changes), as Has updates and app_data_upgrade are theirs; one without, any member.
 * @param {object} parts registry, apps, catalog, scripts, gate, connected, roleOf
 * @param {{ actor: object, options: object }} ctx a gate ctx
 * @param {string} slugOrId the app
 * @param {{ strict?: boolean, first?: (txOptions: object) => Promise<unknown>, then?: (txOptions: object) => Promise<unknown> }} [how]
 */
export async function updateFromTemplate(parts, ctx, slugOrId, { strict = false, first = null, then = null } = {}) {
  const { registry, apps, catalog, scripts, gate, connected, appTests, roleOf, anyapi } = parts;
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
  const pending = pendingUpgrades(template, before.app.templateUpgrades);
  if (pending.length) {
    await mustManage(roleOf, ctx, `${before.app.name}'s update moves the home's records, so only the home's owners and admins can update it: ask one of them to.`);
  }
  // The home's tables before and after the update makes what its template needs: the registry keeps the very same
  // tables while nothing changed them (registry.js tablesOf), so a change, by this update or another's, shows.
  const tablesBefore = await registry.loadTables(options);
  const rulesLeftOut = await prepareTables({ registry, catalog, anyapi }, ctx, template);
  const tablesChanged = tablesBefore !== (await registry.loadTables(options))
    || pending.some((upgrade) => upgrade.steps.some((step) => step.own || step.optional));
  // The bot it comes with (D-144), for an app made before its template brought one: the home's, made if it has none.
  // Its home is told once, in its Activity, as the app takes it ("Budget now comes with Nest Egg", D-148). The template's
  // other bots (D-297) are the home's too, each made if the home hasn't one, and told as it's made.
  const [firstBot, ...others] = connected ? botsOf(found.template) : [];
  const bot = firstBot && !before.app.botId ? await connected().appBot(firstBot, options) : null;
  const joined = [];
  for (const slug of others) {
    const other = await connected().appBot(slug, options);
    if (other?.made) joined.push(other);
  }
  const updated = await gate.withTransaction(ctx, async (txOptions) => {
    await apps.holdHome(txOptions);
    if (first) await first(txOptions);
    const inside = { ...ctx, options: txOptions, txOptions, via: { kind: "upgrade", app: before.app.slug, template: template.key } };
    const upgrades = [];
    for (const upgrade of pending) {
      try {
        const { steps } = await gate.upgrade({ ...inside, via: { ...inside.via, upgrade: upgrade.id } }, upgrade.steps);
        upgrades.push({ id: upgrade.id, note: upgrade.note, steps });
      } catch (error) {
        // A refusal is the update's to explain; the server's own failure stays itself, never a 409 in its words.
        if (!isRefusal(error)) throw error;
        throw upgradeFailed(before.app, upgrade, error, upgrades);
      }
    }
    const { errors: scriptErrors, saved } = await saveScripts(scripts, actor, before.app.slug, template, txOptions);
    // A fork keeps the scripts its template dropped: they may be the person's own, which the Builder merges by hand.
    const dropped = before.app.forked ? 0 : await removeDroppedScripts(scripts, actor, before.app.slug, template, txOptions);
    const summary = `Updated from the ready-made app ${template.name}`;
    const { errors: draftErrors = [] } = await apps.saveDraft(actor, before.app.slug, template.definition, summary, txOptions, {
      fromTemplate: true
    });
    const errors = [...scriptErrors, ...draftErrors];
    if (strict && errors.length) throw new UpdateDoesntFit(errors);
    // The new version's own tests (D-175), run on the draft just saved, on practice data of their own: an update whose
    // tests fail doesn't go through, as one whose upgrade fails doesn't; the Builder's own update (not strict) is
    // told which fail, and Publish waits for them. They run on what the update changes: its screens (its tests with
    // them), its scripts, its tables and its bot. One that changes none of them leaves the app as it was, which its tests
    // would find as they did before, so none run (`tests` null): they start from records of their own, never the home's,
    // so its upgrades' moves of records aren't theirs.
    const screens = !isDeepStrictEqual(before.definition, template.definition);
    const changed = errors.length > 0 || saved || dropped > 0 || tablesChanged || Boolean(bot) || screens;
    const testing = { ...ctx, options: txOptions, txOptions, via: { kind: "template", template: template.key } };
    const tests = appTests && changed ? await appTests.run(testing, { slug: before.app.slug }) : null;
    if (strict && tests && !tests.passed) {
      throw new UpdateDoesntFit([{ message: `its tests don't pass in this home: ${appTests.failureOf(tests)}` }]);
    }
    const taken = [...(bot ? [bot] : []), ...joined];
    const cameWith = taken.length ? { actor, app: before.app.name, bots: taken } : null;
    // An older home's open table the template now keeps to owners and admins takes that access with an owner's or
    // admin's update, once (templateAccess); a member's leaves it.
    const noted = before.app.templateUpgrades;
    const { marks, narrowed } = await templateAccess({ registry, roleOf }, ctx, template, noted, { narrow: true, txOptions });
    const done = [...new Set([...noted, ...pending.map((upgrade) => upgrade.id), ...marks])];
    const marked = { key: template.key, version: templateVersionOf(found.template), botId: bot?.id, cameWith, upgrades: done };
    await apps.markTemplate(before.app.id, marked, txOptions);
    if (then) await then(txOptions);
    return { app: before.app, template: template.key, errors, previous: before.definition, upgrades, tests, rulesLeftOut, narrowed };
  });
  if (updated.narrowed.length) await registry.changed(options);
  // A table an upgrade made each person's own, or a field it made optional, reads so once the update committed: the home's
  // cached tables go.
  if (pending.some((upgrade) => upgrade.steps.some((step) => step.own || step.optional))) await registry.changed(options);
  return updated;
}

/**
 * Runs upgrade steps on an app's own records (D-169), for the Builder merging a fork by hand: all or nothing, through the
 * data gate as the ctx's person, who must be an owner or admin (they change the whole home's records, as Has updates
 * does); a `dryRun` answers the same counts and changes nothing. The steps write only the tables the app uses (its
 * draft's and live screens', and its template's), and copy from any table the person may read.
 * @param {object} parts apps, gate, roleOf
 * @param {object} ctx a gate ctx
 * @param {string} slugOrId the app
 * @param {object[]} steps
 * @param {{ dryRun?: boolean }} [how]
 */
export async function upgradeAppData({ apps, gate, roleOf }, ctx, slugOrId, steps, { dryRun = false } = {}) {
  await mustManage(roleOf, ctx, "Only the home's owners and admins can move an app's records: ask one of them to.");
  const live = await apps.get(slugOrId, {}, ctx.options);
  const draft = await apps.get(slugOrId, { version: "draft" }, ctx.options);
  const found = templateOfApp(draft.app);
  const template = found ? ownCopy(found.template, draft.app.templateCopy) : null;
  const used = new Set([
    ...tablesNamed(live.definition, live.tables),
    ...tablesNamed(draft.definition, draft.tables),
    ...(template ? [...template.tables.map((table) => table.key), ...(template.uses || [])] : [])
  ]);
  const writable = (table) => (used.has(table.key) ? null : `${table.label || table.key} isn't one of ${draft.app.name}'s tables, so this can't change it.`);
  const via = { kind: "upgrade", app: draft.app.slug, by: "builder" };
  const result = await gate.upgrade({ ...ctx, via }, steps, { dryRun, writable });
  return { app: draft.app.slug, name: draft.app.name, dryRun: Boolean(result.dryRun), steps: result.steps };
}

/** The home's tables a definition names (its queries, forms, lines and steps: `from`, `record`, `table`), by key. */
export function tablesNamed(definition, tables = []) {
  const keys = new Set(tables.filter((table) => !table.obsolete).map((table) => table.key));
  const named = new Set();
  const walk = (value, prop) => {
    if (Array.isArray(value)) return value.forEach((item) => walk(item, prop));
    if (value && typeof value === "object") return Object.entries(value).forEach(([key, inner]) => walk(inner, key));
    if (typeof value === "string" && ["from", "record", "table"].includes(prop) && keys.has(value)) named.add(value);
  };
  walk(definition || {}, null);
  if (definition?.public?.tables) Object.keys(definition.public.tables).filter((key) => keys.has(key)).forEach((key) => named.add(key));
  return [...named];
}

/**
 * What bringing an app up to its template would change, changing nothing (D-162): the Builder explains it to the person
 * before anything is applied. Compares the app as it is (its draft, else live) with the template's latest version:
 * screens and scripts the update adds, removes or changes, with the app's and the template's versions of each changed
 * one, and the tables and fields it would add (never removed), its shared tables' too. A fork's own changes show among the changed parts.
 * Its `data` says what happens to the app's records (D-169): the new fields its records will have empty, with how many,
 * and which upgrade fills one; the tables it uses now that the new version no longer does and that hold records, with
 * how many, which stay as they are; and the upgrades that will run, each with its note and steps in words.
 * @param {object} parts registry, apps, scripts, gate
 * @param {object} options the call's
 * @param {string} slugOrId the app
 */
export async function compareWithTemplate({ registry, apps, scripts, gate }, options, slugOrId) {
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
  const data = await dataAfter({ gate, options, now, template, tables, newTables, newFields });
  return {
    app: now.app.slug,
    name: now.app.name,
    template: template.key,
    forked: Boolean(now.app.forked),
    data,
    upToDate: now.app.templateVersion === templateVersionOf(found.template),
    screens,
    scripts: scriptChanges,
    newTables,
    newFields,
    otherSettingsChange: !same({ ...now.definition, screens: undefined }, { ...template.definition, screens: undefined })
  };
}

/**
 * What an update would do to an app's records (compareWithTemplate's `data`, D-169), in counts: each read as the person,
 * so a private table they can't read shows no count (`count: null`). Every table's count in one statement, however many
 * tables the app uses.
 */
async function dataAfter({ gate, options, now, template, tables, newTables, newFields }) {
  const ctx = { options, actor: null, via: { kind: "template" } };
  // Tables the app uses now (its screens, draft or live) that the new version doesn't.
  const kept = new Set([
    ...template.tables.map((table) => table.key),
    ...(template.uses || []),
    ...newTables,
    ...tablesNamed(template.definition, tables)
  ]);
  const left = tablesNamed(now.definition, tables).filter((key) => !kept.has(key));
  const keys = new Set([...newFields.map((entry) => entry.table), ...left]);
  const live = tables.filter((table) => !table.obsolete && keys.has(table.key));
  const counts = live.length ? await gate.counts(ctx, live) : new Map();
  const count = (key) => counts.get(live.find((table) => table.key === key)?.id) ?? null;
  const pending = pendingUpgrades(template, now.app.templateUpgrades);
  const fills = (step, table, field) =>
    (step.fill?.table === table && step.fill.field === field) || (step.copy?.to === table && Object.hasOwn(step.copy.values, field));
  const filledBy = (table, field) => pending.find((upgrade) => upgrade.steps.some((step) => fills(step, table, field)))?.id ?? null;
  const emptyFields = [];
  for (const entry of newFields) {
    const records = count(entry.table);
    if (!records) continue;
    for (const field of entry.fields) {
      const label = field.label ?? field.key;
      emptyFields.push({ table: entry.table, field: field.key, label, records, filledBy: filledBy(entry.table, field.key) });
    }
  }
  // Those left behind that hold records.
  const unused = [];
  for (const key of left) {
    const records = count(key);
    const movedBy = pending.find((upgrade) => upgrade.steps.some((step) => step.copy?.from === key))?.id ?? null;
    if (records !== 0) unused.push({ table: key, records, movedBy });
  }
  const shapes = homeShapes(tables);
  return {
    emptyFields,
    unusedTables: unused,
    upgrades: pending.map(({ id, note, steps }) => ({ id, note, steps: steps.map((step) => stepWords(step, shapes)) }))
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
  // A part of its own, or a ready-made records piece of that kind (D-177: `{ "type": "records", "kind": "calendar" }`).
  const has = (type) => parts.includes(`"type":"${type}"`) || parts.includes(`"kind":"${type}"`);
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
  // The library bot it comes with (D-148), by its slug, or null: a home gets it with the app, once. With several (D-297),
  // `bot` is the first, the app's own, and `bots` all of them in order.
  bot: botsOf(template)[0] || null,
  bots: botsOf(template),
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
  // The same tables as the home will name them (the registry's label from the key), for the card: never a key.
  tableNames: [
    ...(template.uses || []).map((key) => CATALOG.get(key)?.label || humanize(key)),
    // A shared table it adds fields to (To-dos' todos) is named once, among those it uses.
    ...template.tables.filter((table) => !(template.uses || []).includes(table.key)).map((table) => table.label || humanize(table.key))
  ],
  public: Boolean(template.definition.public),
  sample: Object.values(template.sample || {}).some((rows) => rows.length)
}));

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ TEMPLATES, templateVersionOf });
