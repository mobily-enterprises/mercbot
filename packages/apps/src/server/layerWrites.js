import { CALENDAR_PROVIDERS, LINKED, calendarWords, capitalised, createCalendarSync } from "./calendarSync.js";
import { CONTACT_PROVIDERS, LINKED_BOOKS, bookWords, createContactsSync, sourceWords } from "./contactsSync.js";
import { homeIdOf } from "./callOptions.js";
import { layerAsk, layerRecords } from "./layerAccess.js";
import { personOf } from "./scriptConnected.js";
import { layerTableOf } from "./tableCatalog.js";
import { GateError, cleanRecord } from "./validate.js";
import { isFenced } from "./visitorAccess.js";

// Write-through (D-253): a change to an event of a linked Google or Outlook calendar, from anywhere (a form, the Data
// tab, a bot's record tools, an app's script, an import), goes to its calendar first, through the calendar layer, and
// is made here only once that calendar took it. So an app needs no calendar code: it changes its records, and the layer
// keeps them in step. The data gate is wrapped, its own checks unchanged: a call's events are found linked or not in
// reads of their links (a hundred a read) and one of their calendars; a cancellation or a removal goes through the
// layer's removeEvent, and the linked ones' title, times and notes through its changeEvents, each event to its own
// calendar on its own and what the calendars took written here together (D-253, amended 2026-12-06), as the person who
// linked the calendar (everything linked is the home's, so any member's change is made); the rest of the call goes to
// the gate without what the layer made. A refusal, or a change waiting for the person's yes, stops the call there and
// says why: the event refused and those after it change nothing, and the events taken before it are changed in both
// places. A bot's or a script's change waits for the yes its person's approval rules ask for; a person's own is theirs
// to make. No transaction is held across a provider. A linked contact goes the same way (the contacts layer's
// changeContact and removeContact): its book first, then here.

/** The fields of an event the calendar layer changes in its calendar: title, times and notes; status cancels it. */
const CHANGED_THERE = Object.freeze(["title", "starts", "ends", "notes"]);
const READ_MOST = 100;
/** The fields of `values` named in `keys`. */
const only = (values, keys) => Object.fromEntries(keys.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]]));
/** A value as it compares: a link by its id, nothing as empty. */
const plain = (value) => String(value && typeof value === "object" && "id" in value ? value.id : value ?? "");
const MOMENT = /^\d{4}-\d{2}-\d{2}T/u;
/** Whether a field's new value is the one kept: a moment by its time, whichever way it's written. */
function sameValue(kept, value) {
  const [was, now] = [plain(kept), plain(value)];
  if (was === now) return true;
  return MOMENT.test(was) && MOMENT.test(now) && Number.isFinite(Date.parse(was)) && Date.parse(was) === Date.parse(now);
}
/**
 * A read of the layer's own tables the caller may not make (D-138): nothing is found linked, so the call goes to the
 * gate as it came, whose lock reads those tables as the home keeps them and refuses a linked record in its own words.
 */
const unreadable = (error, none) => {
  if (error?.statusCode === 403) return none;
  throw error;
};
/** Whether a home's apps use a layer's tables (a record's sources and their owners): without them, nothing is linked. */
const hasTables = (tables, keys) => keys.every((key) => tables.some((table) => !table.obsolete && table.key === key));
const usesLayer = (tables) => hasTables(tables, ["calendar_events", "calendars"]);
/** Whether a layer's owners can take new records (a field the catalog added later, D-253; an app's update brings it). */
const takesNew = (tables, key, field) =>
  tables.some((table) => !table.obsolete && table.key === key && table.fields.some((entry) => entry.key === field));
const takesNewEvents = (tables) => takesNew(tables, "calendars", "new_events");

/**
 * @param {object} gate the data gate (dataGate.js), wrapped
 * @param {object} dependencies
 * @param {{ loadTables: Function }} dependencies.registry the home's tables
 * @param {() => { run: Function }} dependencies.connected the bots' connected apps, read at call time
 * @param {(reason: string) => { forWorkspace: Function }} dependencies.systemContext
 * @param {() => { forHome: Function }} dependencies.schedule the layers' schedule (layerSchedule.js), read at call time:
 *   it is made after the gate it keeps
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone (homeZone.js),
 *   which a CalDAV calendar's or a feed's floating times are read in
 */
export function withLayerWrites(gate, { registry, connected, systemContext, schedule, homeZone }) {
  /** The home's table by id or key, and the home's tables. */
  async function tableOf(ctx, idOrKey) {
    const tables = await registry.loadTables(ctx.options);
    return { tables, table: tables.find((entry) => !entry.obsolete && (String(entry.id) === String(idOrKey) || entry.key === idOrKey)) };
  }

  const recordsOf = (ctx, tables) => layerRecords(gate, ctx, tables);
  /**
   * The caller may change the table (D-138: a private one, or a chat whose readers may not read it, is refused) before
   * any of it goes to a calendar or book, which takes the change as the person who linked it.
   */
  const mayChange = (ctx, tableIdOrKey) => gate.tableAs(ctx, tableIdOrKey, { forWrite: true });
  /**
   * The values of each linked record among `changes` that change what the layer keeps: a whole record saved (the Data
   * tab's dialog sends every field) sends its calendar or book only what differs from what is kept here, in one read of
   * the records (a hundred a read). Answers `values`, a Map of id → those values by key, and `stored`, the records read.
   */
  async function changedValues(ctx, tables, table, changes, linkedIds) {
    const kept = layerTableOf(table.key);
    const ids = [...new Set(changes.map((change) => String(change.id)).filter((id) => linkedIds.has(id)))];
    const rec = recordsOf(ctx, tables);
    const stored = new Map();
    for (let start = 0; start < ids.length; start += READ_MOST) {
      const found = await rec("list", table.key, { where: "=id in params.ids", params: { ids: ids.slice(start, start + READ_MOST) } });
      for (const record of found) stored.set(String(record.id), record);
    }
    const values = new Map(changes.filter((change) => linkedIds.has(String(change.id))).map(({ id, input }) => {
      const before = stored.get(String(id)) || {};
      const given = byKey(table, input);
      const changing = Object.entries(given).filter(([key, value]) => kept.managed.includes(key) && !sameValue(before[key], value));
      return [String(id), Object.fromEntries(changing)];
    }));
    return { values, stored };
  }

  /**
   * Who makes a change, whatever the layer acts as: a job's own person, else the call's (a member, or the person a bot
   * works for), else a person acting themselves. A calendar or book whose connector keeps it for themselves takes only
   * their changes, though the person who linked it is acted as (the bots' connectedApps.js).
   */
  const writerOf = (ctx) =>
    String(Object.hasOwn(ctx, "person") ? ctx.person ?? "" : personOf(ctx.options) || (ctx.actor?.type === "person" ? ctx.actor.id ?? "" : ""));

  /**
   * A provider's call for a calendar, as the person who linked it (or, for one linked before that was kept, the person
   * changing it). A person's own change is theirs to make; a bot's or a script's waits for the yes its rules ask for.
   */
  const askFor = (ctx, providers, what) => layerAsk({ connected, systemContext }, {
    workspaceId: homeIdOf(ctx.options),
    actorOf: (owner) => owner.linked_by || (ctx.actor?.type === "person" ? ctx.actor.id : ""),
    providers,
    personAsked: ctx.actor?.type === "person",
    missing: `no one is kept as the person who linked this ${what}: link it again`,
    writer: writerOf(ctx)
  });

  /** The calendar layer for a call: changing, removing and making events (it opens no notices here). */
  const calendarLayer = (ctx, tables) => createCalendarSync({
    rec: recordsOf(ctx, tables),
    ask: askFor(ctx, CALENDAR_PROVIDERS, "calendar"),
    notices: null,
    schedule: schedule().forHome(homeIdOf(ctx.options), "calendars"),
    zone: () => homeZone.zoneOf(ctx.options)
  });
  /** The contacts layer for a call: changing and removing contacts. */
  const contactsLayer = (ctx, tables) => createContactsSync({
    rec: recordsOf(ctx, tables),
    ask: askFor(ctx, CONTACT_PROVIDERS, "address book"),
    schedule: schedule().forHome(homeIdOf(ctx.options), "address_books")
  });

  /** The linked contacts among `ids` (a Set), in one read of their sources and one of their books. */
  async function linkedContacts(ctx, tables, ids) {
    if (!hasTables(tables, ["contact_sources", "address_books"])) return new Set();
    return findLinkedContacts(ctx, tables, ids).catch((error) => unreadable(error, new Set()));
  }

  async function findLinkedContacts(ctx, tables, ids) {
    const rec = recordsOf(ctx, tables);
    const sources = [];
    for (let start = 0; start < ids.length; start += READ_MOST) {
      sources.push(...await rec("list", "contact_sources", { where: "=contact in params.ids", params: { ids: ids.slice(start, start + READ_MOST) } }));
    }
    const kept = sources.filter((source) => source.external_id && source.address_book);
    const bookIds = [...new Set(kept.map((source) => String(source.address_book)))];
    const books = bookIds.length ? await rec("list", "address_books", { where: "=id in params.ids", params: { ids: bookIds } }) : [];
    const linked = new Set(books.filter((book) => LINKED_BOOKS.includes(book.provider)).map((book) => String(book.id)));
    return new Set(kept.filter((source) => linked.has(String(source.address_book))).map((source) => String(source.contact)));
  }

  /** The linked events among `ids`: a Map of event id → `{ link, calendar }`, in one read of links and one of calendars. */
  async function linkedEvents(ctx, tables, ids) {
    if (!usesLayer(tables)) return new Map();
    return findLinkedEvents(ctx, tables, ids).catch((error) => unreadable(error, new Map()));
  }

  async function findLinkedEvents(ctx, tables, ids) {
    const rec = recordsOf(ctx, tables);
    const links = [];
    for (let start = 0; start < ids.length; start += READ_MOST) {
      links.push(...await rec("list", "calendar_events", { where: "=event in params.ids", params: { ids: ids.slice(start, start + READ_MOST) } }));
    }
    const kept = links.filter((link) => link.external_id && link.calendar);
    const calendarIds = [...new Set(kept.map((link) => String(link.calendar)))];
    const calendars = calendarIds.length ? await rec("list", "calendars", { where: "=id in params.ids", params: { ids: calendarIds } }) : [];
    const byId = calendars.filter((calendar) => LINKED.includes(calendar.provider)).map((calendar) => [String(calendar.id), calendar]);
    const linked = new Map(byId);
    const ofLink = (link) => ({ link, calendar: linked.get(String(link.calendar)) });
    return new Map(kept.filter((link) => linked.has(String(link.calendar))).map((link) => [String(link.event), ofLink(link)]));
  }

  /** A change's values by field key, whether it came by key or by field id. */
  const byKey = (table, input) => Object.fromEntries(Object.entries(input || {}).map(([name, value]) => [
    table.fields.find((field) => field.id === name)?.key ?? name,
    value
  ]));

  /** Refused, or waiting for a yes: nothing changed, in the layer's words. */
  function stopped(answer) {
    const code = answer.waiting ? "apps_layer_waiting" : "apps_layer_refused";
    throw new GateError(answer.waiting ? 409 : 422, answer.notify, { code });
  }

  /**
   * The events among `changes` ({ id, input }) whose kept fields change, sent through the layer; answers each change's
   * input without what the layer made (null when nothing is left for the gate). Their links, calendars and records are
   * read once for them all; each is sent to its calendar on its own, and what the calendars took is written here
   * together (the layer's changeEvents), never read again or written one at a time.
   */
  async function sendEvents(ctx, tables, table, changes, { asked = false } = {}) {
    const kept = layerTableOf(table.key);
    const touching = changes.filter(({ input }) => kept.managed.some((key) => Object.hasOwn(byKey(table, input), key)));
    const linked = touching.length ? await linkedEvents(ctx, tables, touching.map((change) => String(change.id))) : new Map();
    if (!linked.size) return changes.map(({ input }) => input);
    // A put-away is always sent; a change only for what it changes.
    const differs = asked ? null : await changedValues(ctx, tables, table, changes, new Set(linked.keys()));
    const layer = calendarLayer(ctx, tables);
    const left = [];
    const sending = [];
    for (const { id, input } of changes) {
      if (!linked.has(String(id))) {
        left.push(input);
        continue;
      }
      const values = differs ? differs.values.get(String(id)) : byKey(table, input);
      if (values.status === "Cancelled") {
        const answer = await layer.removeEvent(String(id));
        if (!answer.removed) stopped(answer);
      } else if (Object.hasOwn(values, "status")) {
        throw new GateError(409, "This event is in its own calendar: cancel it there, or remove it here, and both change.", { code: "apps_layer_locked" });
      }
      const there = Object.fromEntries(CHANGED_THERE.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]]));
      if (Object.keys(there).length && values.status !== "Cancelled") {
        const event = differs.stored.get(String(id));
        if (!event) stopped({ notify: "That event is no longer here." });
        sending.push({ event, ...linked.get(String(id)), input: there });
      }
      const rest = Object.fromEntries(Object.entries(byKey(table, input)).filter(([key]) => !kept.managed.includes(key)));
      left.push(Object.keys(rest).length ? rest : null);
    }
    if (sending.length) {
      const answer = await layer.changeEvents(sending);
      if (answer.notify) stopped(answer);
    }
    return left;
  }

  /**
   * The contacts among `changes` whose kept fields change, sent through the layer; answers each change's input without
   * what the layer made (null when nothing is left for the gate).
   */
  async function sendContacts(ctx, tables, table, changes) {
    const kept = layerTableOf(table.key);
    const touching = changes.filter(({ input }) => kept.managed.some((key) => Object.hasOwn(byKey(table, input), key)));
    const linked = touching.length ? await linkedContacts(ctx, tables, touching.map((change) => String(change.id))) : new Set();
    if (!linked.size) return changes.map(({ input }) => input);
    const differs = await changedValues(ctx, tables, table, changes, linked);
    const layer = contactsLayer(ctx, tables);
    const left = [];
    for (const { id, input } of changes) {
      if (!linked.has(String(id))) {
        left.push(input);
        continue;
      }
      const values = byKey(table, input);
      const changing = differs.values.get(String(id));
      if (Object.keys(changing).length) {
        const answer = await layer.changeContact(String(id), changing);
        if (!answer.changed) stopped(answer);
      }
      const rest = Object.fromEntries(Object.entries(values).filter(([key]) => !kept.managed.includes(key)));
      left.push(Object.keys(rest).length ? rest : null);
    }
    return left;
  }

  // A visitor reaches only their own records, which no layer keeps.
  const layerOf = (ctx, table) => (!ctx.layer && !isFenced(ctx) && table ? layerTableOf(table.key)?.layer ?? null : null);
  const isEvents = (ctx, table) => layerOf(ctx, table) === "calendars";
  /** A call's changes sent through its table's layer (events or contacts), or as they came. */
  const send = (ctx, tables, table, changes) => (layerOf(ctx, table) === "calendars" ? sendEvents : sendContacts)(ctx, tables, table, changes);

  async function update(ctx, tableIdOrKey, id, input, options) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!layerOf(ctx, table)) return gate.update(ctx, tableIdOrKey, id, input, options);
    await mayChange(ctx, tableIdOrKey);
    checkedChange(table, input);
    const [left] = await send(ctx, tables, table, [{ id, input }]);
    return left ? gate.update(ctx, tableIdOrKey, id, left, options) : gate.get(ctx, tableIdOrKey, id);
  }

  async function updateMany(ctx, tableIdOrKey, changes, options) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!layerOf(ctx, table) || !Array.isArray(changes)) return gate.updateMany(ctx, tableIdOrKey, changes, options);
    await mayChange(ctx, tableIdOrKey);
    for (const change of changes) checkedChange(table, change?.values);
    const left = await send(ctx, tables, table, changes.map((change) => ({ id: change?.id, input: change?.values })));
    const rest = changes.map((change, index) => ({ id: change.id, values: left[index] })).filter((change) => change.values);
    if (rest.length) await gate.updateMany(ctx, tableIdOrKey, rest, options);
    const now = await gate.getMany(ctx, tableIdOrKey, changes.map((change) => String(change.id)));
    return changes.map((change) => now.get(String(change.id)));
  }

  /**
   * A linked event or contact put away is removed in its calendar or book first; it then stands unlinked, and goes as any
   * record does.
   */
  async function putAway(ctx, tableIdOrKey, ids) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    const kind = layerOf(ctx, table);
    if (kind) await mayChange(ctx, tableIdOrKey);
    if (kind === "calendars") await sendEvents(ctx, tables, table, ids.map((id) => ({ id, input: { status: "Cancelled" } })), { asked: true });
    if (kind !== "contacts") return;
    const linked = await linkedContacts(ctx, tables, ids);
    if (!linked.size) return;
    const layer = contactsLayer(ctx, tables);
    for (const id of ids.filter((entry) => linked.has(String(entry)))) {
      const answer = await layer.removeContact(String(id));
      if (!answer.removed) stopped(answer);
    }
  }

  /**
   * A new event, made in the calendar chosen for new events first when there is one (D-253), then here, linked to it;
   * with none, the home's own. A refusal, or a yes still to come, adds nothing.
   */
  async function create(ctx, tableIdOrKey, input, options) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (layerOf(ctx, table) === "contacts") return createContact(ctx, tables, table, tableIdOrKey, input, options);
    if (!isEvents(ctx, table) || !usesLayer(tables) || !takesNewEvents(tables)) return gate.create(ctx, tableIdOrKey, input, options);
    await mayChange(ctx, tableIdOrKey);
    const values = checkedNew(table, input);
    const layer = calendarLayer(ctx, tables);
    const calendar = await layer.newEventsCalendar(values);
    if (!calendar) return gate.create(ctx, tableIdOrKey, input, options);
    return holding(ctx, "calendars", calendar, calendarWords(calendar), async () => {
      const there = await layer.makeThere(values, calendar);
      if (there?.notify) stopped(there);
      const record = await gate.create(ctx, tableIdOrKey, input, options);
      const link = { event: record.id, calendar: calendar.id, external_id: there.externalId, version: there.version, all_day: false };
      await recordsOf(ctx, tables)("create", "calendar_events", link);
      return record;
    });
  }

  /**
   * A new record's values by key, held to the gate's own checks of them (each value's type, the required fields) before
   * anything goes to a calendar or book: a moment that isn't one is the gate's 400, never sent there.
   */
  const checkedNew = (table, input) => byKey(table, cleanRecord(table, input, { creating: true }));

  /** A change held to the gate's checks of its values before any of it goes to a calendar or book, as a new record is. */
  const checkedChange = (table, input) => cleanRecord(table, input);

  /**
   * Work on a calendar or book while holding its link's lease (D-15, layerSchedule.js): no sync reads it meanwhile, so
   * none brings in what the work makes there before its link here exists. Held by a sync, refused in words.
   */
  async function holding(ctx, kind, owner, name, work) {
    const release = await schedule().forHome(homeIdOf(ctx.options), kind).lease(owner.id);
    if (!release) throw new GateError(409, `${capitalised(name)} is being brought up to date: try again in a moment.`, { code: "apps_layer_busy" });
    try {
      return await work();
    } finally {
      await release();
    }
  }

  /** A new contact, made in the address book chosen for new contacts first when there is one, then here, its source kept. */
  async function createContact(ctx, tables, table, tableIdOrKey, input, options) {
    const usesBooks = hasTables(tables, ["contact_sources", "address_books"]) && takesNew(tables, "address_books", "new_contacts");
    if (!usesBooks) return gate.create(ctx, tableIdOrKey, input, options);
    await mayChange(ctx, tableIdOrKey);
    const values = checkedNew(table, input);
    const layer = contactsLayer(ctx, tables);
    const book = await layer.newContactsBook();
    if (!book) return gate.create(ctx, tableIdOrKey, input, options);
    return holding(ctx, "address_books", book, bookWords(book), async () => {
      const there = await layer.makeThere(only(values, layerTableOf(table.key).managed), book);
      if (there?.notify) stopped(there);
      const record = await gate.create(ctx, tableIdOrKey, input, options);
      const rec = recordsOf(ctx, tables);
      await rec("create", "contact_sources", { contact: record.id, address_book: book.id, external_id: there.externalId, version: there.version });
      await rec("update", "contacts", String(record.id), { comes_from: sourceWords(book) });
      return gate.get(ctx, tableIdOrKey, String(record.id));
    });
  }

  async function markObsolete(ctx, tableIdOrKey, id, options) {
    await putAway(ctx, tableIdOrKey, [String(id)]);
    return gate.markObsolete(ctx, tableIdOrKey, id, options);
  }

  async function markObsoleteMany(ctx, tableIdOrKey, ids, options) {
    if (Array.isArray(ids)) await putAway(ctx, tableIdOrKey, ids.map(String));
    return gate.markObsoleteMany(ctx, tableIdOrKey, ids, options);
  }

  return Object.freeze({
    ...gate,
    create,
    update,
    updateMany,
    markObsolete,
    markObsoleteMany
  });
}
