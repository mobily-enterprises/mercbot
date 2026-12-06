import { LINKED, READ_ONLY, READ_ONLY_WORDS, calendarWords } from "./calendarSync.js";
import { LINKED_BOOKS, bookWords } from "./contactsSync.js";
import { LAYER_LINKS, layerTableOf } from "./tableCatalog.js";
import { whereFor } from "./scriptChecks.js";
import { GateError } from "./validate.js";

// The layers' locks (D-252): on a record a layer keeps in step with its provider (an event of a linked calendar, a
// contact of a linked address book, of every provider the layers know), the fields the layer keeps change only through
// the layer, whoever writes: a form, the Data tab, a bot's record tools or bulk changes (changeRecords.js), an app's
// script, an import. Its other fields, and records of no linked calendar or book, change freely. The layer's own writes
// (`ctx.layer`) pass; a visitor reaches only their own records, which no layer keeps. A call's records are checked
// together: one read of their sources and one of their calendars or books, never a read a record.
// What links them is the layer's too (the review, 5 Dec 2026, extending D-252): a linked calendar's or address book's
// provider, account, id there and who linked it (the layer reads and writes as that person, so anyone else setting it
// would act as them), where its reading stands and its notices' channel (handed to the provider as that person), and an
// event's or contact's link to it, are made, changed and put away only by the layer, in a
// Calendars or Address books part, a script's calendars or addressBooks, or a bot's link. A practice copy's rows (an
// app's tests, a draft's preview) are play data no layer reads, so they're left free.

/** A layer table's sources: the table linking each record to its calendar or book, and what's named in its refusals. */
const SOURCES = Object.freeze({
  calendars: Object.freeze({ source: "calendar_events", record: "event", book: "calendar", books: "calendars", linked: LINKED }),
  contacts: Object.freeze({ source: "contact_sources", record: "contact", book: "address_book", books: "address_books", linked: LINKED_BOOKS })
});
const READ_MOST = 100;
/**
 * The fields of a calendar or address book that link it, and where its reading stands and its live notices' channel
 * (tableCatalog.js LAYER_LINKS): each is handed to its provider as the person who linked it, and for Outlook the cursor
 * and page position are Graph addresses (microsoftApps.js), which set by hand would read the linker's other calendars or
 * every contact of a book linked as one group into the home (the security pass, 5 Dec 2026).
 */
const linkFieldsOf = (tableKey) => LAYER_LINKS[tableKey].fields;
const OWNERS = Object.freeze({ calendars: LINKED, address_books: LINKED_BOOKS });
/** The tables linking a record to its calendar or book: the field naming it, its table, and the fields that link. */
const LINKS = Object.freeze({
  calendar_events: Object.freeze({ owner: "calendar", owners: "calendars", fields: Object.freeze(["calendar", "external_id"]) }),
  contact_sources: Object.freeze({ owner: "address_book", owners: "address_books", fields: Object.freeze(["address_book", "external_id"]) })
});
/** A value as a lock compares it: a link by its record's id, nothing as empty. */
const plain = (value) => String((value && typeof value === "object" ? value.id : value) ?? "");

/** A record as the home keeps it (by field id; a link its record's id), by its fields' keys. */
const byKeys = (table, record) => Object.fromEntries(table.fields.map((field) => [field.key, record[field.id]]));
/** A link's record id, kept as an id or read as `{ id, label }`. */
const linkId = (value) => (value && typeof value === "object" ? value.id : value) ?? null;

/** Why a change is refused: the record's calendar or book, in the person's words. */
function refusal(layer, owner) {
  if (layer === "calendars") {
    if (READ_ONLY.includes(owner.provider)) return READ_ONLY_WORDS;
    const name = calendarWords(owner);
    return `This event is in ${name}: change it with Change on its page in the Calendar app (or ask Planner), so ${name} changes too.`;
  }
  const from = owner.provider === "CardDAV" ? "a CardDAV address book" : bookWords(owner);
  return `This contact comes from ${from}: change it there, and it changes here.`;
}

/** Why a change to what links a calendar or book (or a record to one) is refused, its provider named. */
function linkRefusal(ownersKey, owner) {
  if (ownersKey === "calendars") {
    return `This calendar is linked to ${calendarWords(owner)}: it's linked, unlinked and kept by the calendar layer (a Calendars part, ` +
      "or ask Planner), so its account, its id there, who linked it and its events' links aren't changed by hand.";
  }
  return `This address book is linked to ${bookWords(owner)}: it's linked, unlinked and kept by the contacts layer (an Address books ` +
    "part), so its account, its id there, who linked it and its contacts' links aren't changed by hand.";
}
const locked = (ownersKey, owner) => new GateError(409, linkRefusal(ownersKey, owner), { code: "apps_layer_locked", params: { provider: owner.provider } });

/** The roles that manage a home (config/roles.js), who unlink and choose any linked calendar or book. */
const MANAGERS = Object.freeze(["owner", "admin"]);
/**
 * Refuses `person` (a run's, scriptPeople.js `personOfRun`: `{ id, role }`, null for no one) unlinking a linked calendar
 * or address book (`ownersKey`: "calendars" or "address_books"), or changing whether the home's new events or contacts go
 * to it, unless they linked it or manage the home (the person's rule, 6 Dec 2026). One of the home's own is anyone's.
 */
export function checkKeeper(person, ownersKey, owner) {
  if (!owner || !OWNERS[ownersKey].includes(plain(owner.provider))) return;
  if (mayKeep(person, owner)) return;
  const [what, name, records] = ownersKey === "calendars" ? ["calendar", calendarWords(owner), "events"] : ["address book", bookWords(owner), "contacts"];
  throw new GateError(403, `This ${what} is linked to ${name} by someone else: only they, or the home's owners and admins, unlink it or change ` +
    `whether the home's new ${records} go to it.`, { code: "apps_layer_not_yours", params: { provider: plain(owner.provider) } });
}

/** Whether `person` linked `owner` or manages the home: who unlinks it and chooses it for new records (checkKeeper). */
const mayKeep = (person, owner) =>
  Boolean(person) && (MANAGERS.includes(person.role) || Boolean(person.id && plain(owner.linked_by) === String(person.id)));

/**
 * What a part shows of a linked calendar's or book's keeper, for `person` (a run's, as checkKeeper takes them): who linked
 * it (`linkedBy`, a person's id, "" for no one), whether it was them (`byYou`), and whether they may unlink it or choose
 * it for new records (`yours`), as the server holds them to it.
 */
export function keeperStatus(person, owner) {
  const linkedBy = plain(owner.linked_by);
  return { linkedBy, byYou: Boolean(person?.id) && linkedBy === String(person.id), yours: mayKeep(person, owner) };
}

/** The field saying a calendar or book takes the home's new records. */
const NEW_FLAG = Object.freeze({ calendars: "new_events", address_books: "new_contacts" });

/**
 * Refuses `person` unlinking the calendar or book `id` (checkKeeper), reading it through `rec` (a script's records).
 * @param {(operation: string, table: string, ...args: unknown[]) => Promise<any>} rec
 */
export async function keeperUnlinks(person, ownersKey, rec, id) {
  checkKeeper(person, ownersKey, await rec("get", ownersKey, String(id)));
}

/**
 * Refuses `person` choosing the calendar or book `id` for the home's new records (none, when empty) unless each one whose
 * choice changes is theirs to change (checkKeeper): the one chosen, and any it takes them from. Two reads.
 */
export async function keeperChooses(person, ownersKey, rec, id) {
  const flag = NEW_FLAG[ownersKey];
  const chosen = await rec("list", ownersKey, { where: `=${flag} == params.yes`, params: { yes: true }, limit: 100 });
  const target = id ? await rec("get", ownersKey, String(id)) : null;
  const changing = [...chosen.filter((entry) => String(entry.id) !== String(id)), ...(target && !target[flag] ? [target] : [])];
  for (const owner of changing) checkKeeper(person, ownersKey, owner);
}

/**
 * @param {object} dependencies
 * @param {(ctx: object, tables: object[], table: object) => Promise<object>} dependencies.apiFor the gate's AnyAPI for a
 *   ctx's home (its practice copy, its run's transaction)
 * @param {(table: object, row: object) => object} dependencies.toRecord a row as the gate's record, by field id
 */
export function createLayerLocks({ apiFor, toRecord }) {
  /**
   * The records of `key` whose `field` is one of `values`, a hundred values a read, as the home keeps them: past the
   * table-access fence (still within the home), so the lock holds, and refuses in its own words, whatever the writer may
   * read of the layer's own tables (a record's sources, their calendars or books).
   */
  async function whereIn(ctx, tables, key, field, values) {
    const table = tables.find((entry) => entry.key === key && !entry.obsolete);
    if (!table || !values.length) return [];
    const api = await apiFor(ctx, tables, table);
    const found = [];
    for (let start = 0; start < values.length; start += READ_MOST) {
      const where = whereFor(table, `=${field} in params.values`, { values: values.slice(start, start + READ_MOST) });
      const { data } = await api.resources[table.id].query({ queryParams: { page: { size: READ_MOST } } }, { where });
      found.push(...data.map((row) => toRecord(table, row)).map((record) => ({ id: String(record.id), ...byKeys(table, record) })));
    }
    return found;
  }

  /**
   * Refuses a change by anyone but the layer to fields the layer keeps, on records of a linked calendar or book.
   * @param {object} ctx the caller's
   * @param {object[]} tables the home's tables
   * @param {object} table the table written
   * @param {Array<{ id: string, before: object, values: object | null }>} changes each record's stored row and its new
   *   values by field id (null: put away)
   */
  async function check(ctx, tables, table, changes) {
    if (ctx.layer || !changes.length) return;
    if (!ctx.practice && (OWNERS[table.key] || LINKS[table.key])) return checkLinking(ctx, tables, table, changes);
    const kept = layerTableOf(table.key);
    if (!kept) return;
    const keptIds = idsOf(table, kept.managed);
    const touched = changes.filter(({ before, values }) => values === null
      || keptIds.some((fieldId) => Object.hasOwn(values, fieldId) && String(values[fieldId] ?? "") !== String(before[fieldId] ?? "")));
    if (!touched.length) return;
    const { source, record, book, books, linked: providers } = SOURCES[kept.layer];
    const links = (await whereIn(ctx, tables, source, record, touched.map((change) => String(change.id))))
      .filter((link) => link.external_id); // one deleted there has no id there, and links nothing
    const owners = await whereIn(ctx, tables, books, "id", [...new Set(links.map((link) => linkId(link[book])).filter(Boolean).map(String))]);
    const linked = owners.find((owner) => providers.includes(owner.provider));
    if (!linked) return;
    throw new GateError(409, refusal(kept.layer, linked), { code: "apps_layer_locked", params: { provider: linked.provider } });
  }

  /**
   * The live field ids of `keys` in `table`: a field removed before (in a home from before its fields were kept) holds
   * nothing the layer reads, so the lock never judges a row by it.
   */
  const idsOf = (table, keys) => table.fields.filter((field) => !field.obsolete && keys.includes(field.key)).map((field) => field.id);

  /**
   * Refuses anyone but the layer a change to what links a calendar or book, or a record to one, while it is linked or
   * would be: `changes` as `check` takes them; a new record's values as one with nothing before it.
   */
  async function checkLinking(ctx, tables, table, changes) {
    const touchedBy = (keys) => {
      const ids = idsOf(table, keys);
      const differs = (before, values) => ids.some((id) => Object.hasOwn(values, id) && plain(values[id]) !== plain(before[id]));
      return changes.filter(({ before, values }) => values === null || differs(before, values));
    };
    if (OWNERS[table.key]) {
      const providerId = idsOf(table, ["provider"])[0];
      const isLinked = (row) => Boolean(row) && OWNERS[table.key].includes(plain(row[providerId]));
      const hit = touchedBy(linkFieldsOf(table.key)).find(({ before, values }) => isLinked(before) || isLinked(values));
      if (hit) throw locked(table.key, { provider: plain(isLinked(hit.before) ? hit.before[providerId] : hit.values[providerId]) });
      return;
    }
    const { owner, owners, fields } = LINKS[table.key];
    const [ownerId, externalId] = idsOf(table, [owner, "external_id"]);
    const linking = (row) => (row && plain(row[externalId]) ? plain(row[ownerId]) : "");
    const touched = touchedBy(fields);
    const ownersOf = ({ before, values }) => [linking(before), linking(values && { ...before, ...values })];
    const ownerIds = [...new Set(touched.flatMap(ownersOf).filter(Boolean))];
    const linkedOwner = (await whereIn(ctx, tables, owners, "id", ownerIds)).find((row) => OWNERS[owners].includes(row.provider));
    if (linkedOwner) throw locked(owners, linkedOwner);
  }

  /** Refuses anyone but the layer a new calendar or book made linked, or a new record linked to one (`values` by field id). */
  async function created(ctx, tables, table, values) {
    if (ctx.layer || ctx.practice || !(OWNERS[table.key] || LINKS[table.key])) return;
    await checkLinking(ctx, tables, table, [{ id: null, before: {}, values }]);
  }

  return Object.freeze({
    check,
    created
  });
}
