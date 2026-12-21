import { CALENDAR_PROVIDERS, LINKED, createCalendarSync, linkedWhere } from "./calendarSync.js";
import { dataOnly } from "../shared/index.js";
import { homeIdOf } from "./callOptions.js";
import { LINKED_BOOKS } from "./contactsSync.js";
import { layerAsk, layerRecords } from "./layerAccess.js";

// The home's layers as bots reach them (D-255): which calendars and address books are linked, for the bots' current-state
// note, so they read and change those events and contacts as the home's records (the layers keep them in step); and a
// calendar listed and linked from a chat, as the Calendars part links one, as the person the bot works for (the card
// they said yes to), its tables made when the home has none yet.


const hasTable = (tables, key) => tables.some((table) => !table.obsolete && table.key === key);
/** The most linked calendars, and books, the bots' line names: one read's; past them it says there are more. */
const SAID_ROWS = 100;
/** The most of a calendar's or book's name, or its account's, the bots' line says. */
const SAID_MOST = 80;
/**
 * A name as the bots' line says it: one line (its breaks and control characters as spaces), at most SAID_MOST characters.
 * It comes from a provider (a feed's from whoever publishes it), a member (the Data tab) or an account's label, and the
 * line goes into every bot's current state "from the system": none may add a line of its own there.
 */
const said = (text) => {
  const one = String(text ?? "").replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return one.length > SAID_MOST ? `${one.slice(0, SAID_MOST - 1)}…` : one;
};

/**
 * @param {object} dependencies
 * @param {object} dependencies.gate the data gate, unwrapped (the layer's writes pass its locks as `ctx.layer`)
 * @param {{ loadTables: Function }} dependencies.registry
 * @param {{ ensureTable: Function }} dependencies.catalog the shared tables (tableCatalog.js)
 * @param {() => { run: Function }} dependencies.connected the bots' connected apps, read at call time
 * @param {Function} dependencies.systemContext
 * @param {{ forHome: Function, address: Function }} dependencies.schedule the layers' schedule (layerSchedule.js)
 * @param {{ seal: (text: string) => string }} dependencies.webhooks appWebhooks.js, which seals a calendar's token
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone (homeZone.js),
 *   which a CalDAV calendar's or a feed's floating times are read in
 */
export function createHomeLayers({ gate, registry, catalog, connected, systemContext, schedule, webhooks, homeZone }) {
  const system = (options) => ({ options, actor: { type: "system", id: null, name: "Layers" }, via: { kind: "layer" } });

  /**
   * The bots' line about the home's linked calendars and address books, or "" when none is linked: a read a layer whose
   * tables the home has, and one of a single row past a full one.
   * @param {object} options the call's
   */
  async function stateLine(options) {
    const tables = await registry.loadTables(options);
    const rec = layerRecords(gate, system(options), tables);
    // A full read says there are more when one more is there (a read past it, of one row), never reading as all of them.
    const named = (rows) => [...rows.slice(0, SAID_ROWS).map((row) => `${said(row.name)} (${said(row.account)})`), ...(rows.length > SAID_ROWS ? ["and more"] : [])];
    const linkedTo = async (key, names) => {
      if (!hasTable(tables, key)) return [];
      const rows = await rec("list", key, { ...linkedWhere(names), limit: SAID_ROWS });
      return rows.length < SAID_ROWS ? rows : [...rows, ...await rec("list", key, { ...linkedWhere(names), limit: 1, page: SAID_ROWS + 1 })];
    };
    const calendars = await linkedTo("calendars", LINKED);
    const books = await linkedTo("address_books", LINKED_BOOKS);
    if (!calendars.length && !books.length) return "";
    // Their names are the home's data, set by a provider (a feed's by whoever publishes it) or a member: marked as the
    // home's records are for a bot (dataOnly), on the one line (2026-12-06).
    const linked = { ...(calendars.length ? { calendars: named(calendars) } : {}), ...(books.length ? { "address books": named(books) } : {}) };
    return `Linked to the home (everyone in it sees them; Mercbot keeps them in step): ${dataOnly(linked).replaceAll("\n", " ")}. ` +
      "Read and change their events and contacts as the home's records (events, contacts): a change goes to Google or Outlook " +
      "first by itself.";
  }

  /** The calendar layer for a call, as the person `userId` (a chat's person, who said yes on its card). */
  function calendarLayer(ctx, userId, tables) {
    const homeId = homeIdOf(ctx.options);
    const rec = hasTable(tables, "calendars") ? layerRecords(gate, ctx, tables) : async () => [];
    const ask = layerAsk({ connected, systemContext }, {
      workspaceId: homeId,
      actorOf: () => userId,
      providers: CALENDAR_PROVIDERS,
      personAsked: true,
      missing: "no one is named to link it as"
    });
    const notices = { address: (_provider, calendarId) => schedule.address(homeId, calendarId), token: (calendarId) => webhooks.seal(`calendar ${calendarId}`) };
    return createCalendarSync({ rec, ask, notices, schedule: schedule.forHome(homeId, "calendars"), zone: () => homeZone.zoneOf(ctx.options) });
  }

  /** The calendars of the person's connected Google and Outlook accounts, each with whether it's linked to the home. */
  async function calendarChoices(ctx, userId) {
    return calendarLayer(ctx, userId, await registry.loadTables(ctx.options)).available();
  }

  /**
   * A calendar linked to the home as the person `userId`: the home's calendar tables made first when it has none, then
   * the calendar's events read in and its changes asked to come live.
   * @param {{ provider: string, account: string, id: string, name: string, colour?: string }} chosen
   */
  async function linkCalendar(ctx, userId, chosen) {
    if (!LINKED.includes(chosen.provider)) throw new Error(`a calendar is linked from ${LINKED.join(" or ")}`);
    // A calendar whose connector keeps its account for themselves is linked by them alone: its layer changes it from now on.
    const asPerson = { context: systemContext("a calendar is linked as the person who said yes").forWorkspace(homeIdOf(ctx.options), { actorId: String(userId) }) };
    await connected().mayChange(asPerson, { app: CALENDAR_PROVIDERS[chosen.provider], account: String(chosen.account) });
    await catalog.ensureTable(ctx, "calendar_events");
    const tables = await registry.loadTables(ctx.options);
    const { calendar, read } = await calendarLayer(ctx, userId, tables).link({
      provider: chosen.provider,
      account: String(chosen.account),
      externalId: String(chosen.id),
      name: String(chosen.name || chosen.id),
      colour: String(chosen.colour || ""),
      linkedBy: String(userId)
    });
    return {
      id: calendar.id,
      ...read
    };
  }

  return Object.freeze({
    stateLine,
    calendarChoices,
    linkCalendar
  });
}
