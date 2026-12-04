import { LINKED, READ_ONLY, READ_ONLY_WORDS, calendarWords } from "./calendarSync.js";
import { LINKED_BOOKS, bookWords } from "./contactsSync.js";
import { layerTableOf } from "./tableCatalog.js";
import { whereFor } from "./scriptChecks.js";
import { GateError } from "./validate.js";

// The layers' locks (D-252): on a record a layer keeps in step with its provider (an event of a linked calendar, a
// contact of a linked address book, of every provider the layers know), the fields the layer keeps change only through
// the layer, whoever writes: a form, the Data tab, a bot's record tools or bulk changes (changeRecords.js), an app's
// script, an import. Its other fields, and records of no linked calendar or book, change freely. The layer's own writes
// (`ctx.layer`) pass; a visitor reaches only their own records, which no layer keeps. A call's records are checked
// together: one read of their sources and one of their calendars or books, never a read a record.

/** A layer table's sources: the table linking each record to its calendar or book, and what's named in its refusals. */
const SOURCES = Object.freeze({
  calendars: Object.freeze({ source: "calendar_events", record: "event", book: "calendar", books: "calendars", linked: LINKED }),
  contacts: Object.freeze({ source: "contact_sources", record: "contact", book: "address_book", books: "address_books", linked: LINKED_BOOKS })
});
const READ_MOST = 100;

/** A record the gate read (by field id; a link `{ id, label }`), by its fields' keys. */
const byKeys = (table, record) => Object.fromEntries(table.fields.map((field) => [field.key, record[field.id]]));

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

/**
 * @param {object} dependencies
 * @param {(ctx: object, table: string, options: object) => Promise<{ records: object[] }>} dependencies.read the gate's read
 */
export function createLayerLocks({ read }) {
  /** The records of `key` whose `field` is one of `values`, read a hundred values at a time. */
  async function whereIn(ctx, tables, key, field, values) {
    const table = tables.find((entry) => entry.key === key && !entry.obsolete);
    if (!table || !values.length) return [];
    const found = [];
    for (let start = 0; start < values.length; start += READ_MOST) {
      const params = { values: values.slice(start, start + READ_MOST) };
      const { records } = await read(ctx, table.id, { where: whereFor(table, `=${field} in params.values`, params), page: { size: READ_MOST } });
      found.push(...records.map((record) => ({ id: String(record.id), ...byKeys(table, record) })));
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
    const kept = layerTableOf(table.key);
    if (ctx.layer || !kept || !changes.length) return;
    const keptIds = table.fields.filter((field) => kept.managed.includes(field.key)).map((field) => field.id);
    const touched = changes.filter(({ before, values }) => values === null
      || keptIds.some((fieldId) => Object.hasOwn(values, fieldId) && String(values[fieldId] ?? "") !== String(before[fieldId] ?? "")));
    if (!touched.length) return;
    const { source, record, book, books, linked: providers } = SOURCES[kept.layer];
    const links = (await whereIn(ctx, tables, source, record, touched.map((change) => String(change.id))))
      .filter((link) => link.external_id); // one deleted there has no id there, and links nothing
    const owners = await whereIn(ctx, tables, books, "id", [...new Set(links.map((link) => link[book]?.id).filter(Boolean).map(String))]);
    const linked = owners.find((owner) => providers.includes(owner.provider));
    if (!linked) return;
    throw new GateError(409, refusal(kept.layer, linked), { code: "apps_layer_locked", params: { provider: linked.provider } });
  }

  return Object.freeze({ check });
}
