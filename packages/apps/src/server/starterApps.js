// Every home starts with two mini apps on the shared tables, Contacts and To-dos (D-130): empty, published, the first
// time the home is opened (a new home is opened as soon as it's made; one made before them, at its next open). The home's
// app settings note when a server took the home's turn to add them (a claim) and when they were added, so they're added
// once, whoever opens it and however many pages ask at once. A failure never stops the home from opening: it's logged and
// tried again at the next open; a server that stopped part way (D-19) leaves only its claim, which an open takes once
// it's CLAIM_MS old. A home that already has an app of that name (its own Contacts, say) keeps its own, and gets no
// second one.
// Calendar, the sample app, comes the same way (D-277), with Planner, the bot it comes with, as installing it brings it:
// to a new home with the others, and to a home that had them before Calendar was one, at its next open, once. A home
// that has an app named Calendar or one from its template, or removed one (a removed app keeps its row, D-149), gets
// none, and its own note means it never comes back once it's removed.
import { BUNDLED_TEMPLATES, botsOf } from "./templates.js";

const STARTERS = ["contacts", "todos"];
// The shared tables a home has from the start, empty, besides its starter apps' (D-141): List items, which every simple
// list uses, so the Data tab shows it before any list app is installed.
const STARTER_TABLES = ["list_items"];
// Their templates' names, as a home's own app of that name is compared.
const NAMES = Object.freeze({ contacts: "contacts", todos: "to-dos", calendar: "calendar" });
const SAMPLE = "calendar";
const MERCBOT = Object.freeze({ type: "system", id: null, name: "Mercbot" });
// How long a server's claim of a home's turn holds: adding them takes seconds, so an older claim is a stopped server's.
const CLAIM_MS = 10 * 60 * 1000;
/**
 * The library bots the starter apps come with, by slug, as their templates name them (D-277: Planner, Calendar's). Each
 * is its app's bot (D-144: the home's bot on that template), not one the person added: the welcome chat still asks what
 * the home is for (onboarding.js), and the main bot doesn't announce it as the app brings it (botTeams.js appBot).
 */
export const STARTER_APP_BOTS = Object.freeze(BUNDLED_TEMPLATES
  .filter((template) => [...STARTERS, "calendar"].includes(template.key))
  .flatMap(botsOf));
// Each part a home gets once, by the settings field that says it has and the one a server claims its turn in (in one
// transaction, D-15), with what the server's log says when adding it failed and when its next try couldn't be set.
const PARTS = Object.freeze([
  Object.freeze({
    marker: "starterAppsAt",
    claim: "starterAppsClaimedAt",
    failed: "Adding a home's starter apps failed; they're tried again at its next open",
    stuck: "A home's starter apps couldn't be set to be tried again; they won't be added until it's cleared."
  }),
  Object.freeze({
    marker: "sampleCalendarAt",
    claim: "sampleCalendarClaimedAt",
    failed: "Adding a home's Calendar failed; it's tried again at its next open",
    stuck: "A home's Calendar couldn't be set to be tried again; it won't be added until it's cleared."
  })
]);
const MARKERS = PARTS.map((part) => part.marker);

/**
 * @param {object} dependencies
 * @param {object} dependencies.appSettings the home's app settings rows
 * @param {object} dependencies.appRows the home's apps and views, removed ones too
 * @param {(ctx: object, key: string, settings?: object) => Promise<{ app: object, errors: object[] }>} dependencies.installTemplate
 * @param {{ publish: Function, list: Function }} dependencies.apps the app store
 * @param {(ctx: object, key: string) => Promise<unknown>} dependencies.ensureTable makes a shared table (the catalog's)
 * @param {() => Date} [dependencies.now] the clock a claim is stamped and judged by
 */
export function createStarterApps({ appSettings, appRows, installTemplate, apps, ensureTable, now = () => new Date() }) {
  const settingsOf = async (options) => (await appSettings.query({ page: { size: 1 } }, options)).records[0] ?? null;

  /**
   * Takes the home's turn to add what it hasn't had, once: the parts not added that no server has claimed in the last
   * CLAIM_MS, each claimed now. Answers the settings row's id and the parts' markers that are this caller's to add.
   */
  async function claim(options) {
    return appSettings.withTransaction(options, async (txOptions) => {
      await appSettings.createMany([{}], { ...txOptions, onConflict: { keys: ["workspaceId"], action: "ignore" }, returning: "none" });
      const settings = await appSettings.lock((await settingsOf(txOptions)).id, txOptions);
      const at = now();
      const free = (part) => !settings[part.claim] || at.getTime() - new Date(settings[part.claim]).getTime() >= CLAIM_MS;
      const due = PARTS.filter((part) => !settings[part.marker] && free(part));
      if (due.length) {
        await appSettings.patch(settings.id, Object.fromEntries(due.map((part) => [part.claim, at.toISOString()])), { ...txOptions, returning: "none" });
      }
      return { id: settings.id, due: due.map((part) => part.marker) };
    });
  }

  /** Installs the template `key` as Mercbot; a home whose own tables clash keeps the draft for its Builder, else it's live. */
  async function add(ctx, key) {
    const { app, errors } = await installTemplate(ctx, key);
    if (errors.length) console.warn(`The ${key} starter app is a draft in this home: ${errors[0].message}`);
    else await apps.publish(MERCBOT, app.slug, {}, ctx.options);
  }

  const nameOf = (app) => app.name.trim().toLowerCase();

  /** Contacts and To-dos, each unless the home has an app of its name, and the shared tables every home has. */
  async function addStarters(ctx) {
    const named = new Set((await apps.list({}, ctx.options)).apps.map(nameOf));
    for (const key of STARTERS) if (!named.has(NAMES[key])) await add(ctx, key);
    for (const key of STARTER_TABLES) await ensureTable(ctx, key);
  }

  /** Whether the home has or had a Calendar: one from its template, or named so in any case, removed or not. */
  async function hadCalendar(options) {
    const fromTemplate = await appRows.query({ filters: { templateKey: SAMPLE }, fields: ["id"], page: { size: 1 } }, options);
    if (fromTemplate.records.length) return true;
    const named = await appRows.queryAll({ filters: { nameHas: NAMES[SAMPLE] }, fields: ["name"] }, options);
    // readable-check: allow narrow-in-query - data: nameHas finds every name with "calendar" in it, any case, and the apps have no filter for a whole name in any case; this keeps the one that is it
    return named.some((row) => nameOf(row) === NAMES[SAMPLE]);
  }

  /** Calendar, unless the home has or had one. */
  async function addCalendar(ctx) {
    if (!(await hadCalendar(ctx.options))) await add(ctx, SAMPLE);
  }

  const ADDS = Object.freeze({ starterAppsAt: addStarters, sampleCalendarAt: addCalendar });

  /**
   * The home's starter apps and Calendar, made the first time it's opened: one read when they're there already, whose
   * settings row it answers (for the Builder the same request asks of it); null otherwise.
   * @param {object} options the call's options: the home, as the person opening it
   */
  async function ensure(options) {
    let id;
    let due;
    try {
      const settings = await settingsOf(options);
      if (settings && MARKERS.every((marker) => settings[marker])) return settings;
      ({ id, due } = await claim(options));
    } catch (error) {
      console.warn(`Checking a home's starter apps failed; they're checked again at its next open: ${error?.message}`);
      return null;
    }
    const ctx = { options, actor: MERCBOT, via: { kind: "template" } };
    for (const part of PARTS.filter((each) => due.includes(each.marker))) {
      try {
        await ADDS[part.marker](ctx);
        // Added: the home has it now, and its claim is done.
        await appSettings.patch(id, { [part.marker]: now().toISOString(), [part.claim]: null }, { ...options, returning: "none", missing: "skip" });
      } catch (error) {
        console.warn(`${part.failed}: ${error?.message}`);
        await tryAgainLater(part, options);
      }
    }
    return null;
  }

  /** Clears the part's claim, so the home's next open adds it; the log says when it can't. */
  async function tryAgainLater(part, options) {
    try {
      // None when the home went meanwhile: nothing is left to try.
      const settings = await settingsOf(options);
      if (settings) await appSettings.patch(settings.id, { [part.marker]: null, [part.claim]: null }, { ...options, returning: "none" });
    } catch (stuck) {
      console.warn(part.stuck, stuck);
    }
  }

  return Object.freeze({
    ensure
  });
}
