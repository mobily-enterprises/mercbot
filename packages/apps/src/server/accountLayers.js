import { PAGE_MAX } from "../shared/index.js";
import { CALENDAR_PROVIDERS, accountKeyOf, createCalendarSync } from "./calendarSync.js";
import { CONTACT_PROVIDERS } from "./contactsSync.js";
import { layerAsk, layerRecords } from "./layerAccess.js";
import { scriptRecord, whereFor } from "./scriptChecks.js";

// A connected account that goes takes its copies with it (D-315): when an account is removed from a home (its bin,
// Remove from this home, its person leaving the home or deleting their account, a disconnect by whoever runs the copy),
// every calendar and address book of the home linked through it is unlinked, its provider's notices stopped, and
// everything the home kept from it is deleted, not put away: the calendar's events and their links, the book's contacts
// and their sources, their Activity entries, and the calendar or book itself. A person's own unlink in an app
// (scriptCalendars.js, scriptAddressBooks.js) is not this: it keeps the copy as the home's own (calendarSync.js unlink).
// A calendar or book is the account's when its provider is the account's app (CALENDAR_PROVIDERS, CONTACT_PROVIDERS) and
// its account is the account's address (accountKeyOf, which a rename in Connect apps never changes). An organisation a
// book's contacts named stays: the home's own records (a deal, another contact) may name it too.

/** The kinds of linked records an account's copies are, each with its table, its providers and what it keeps. */
const KINDS = Object.freeze([
  Object.freeze({ kind: "calendars", table: "calendars", providers: CALENDAR_PROVIDERS, links: "calendar_events", linkField: "calendar", kept: "events", keptField: "event" }),
  Object.freeze({ kind: "address_books", table: "address_books", providers: CONTACT_PROVIDERS, links: "contact_sources", linkField: "address_book", kept: "contacts", keptField: "contact" })
]);

/** The provider names of a kind that are an app's (a calendar's `provider` "Google" is the google-calendar app's). */
const namesOf = (providers, pluginId) => Object.keys(providers).filter((name) => providers[name] === pluginId);

/**
 * @param {object} dependencies
 * @param {import("./types.js").Anyapi} dependencies.anyapi the homes' runtime tables, whose records are deleted here
 * @param {object} dependencies.gate the data gate, unwrapped (a calendar's notices are stopped through the layer)
 * @param {{ loadTables: Function }} dependencies.registry
 * @param {() => { run: Function }} dependencies.connected the bots' connected apps, read at call time
 * @param {Function} dependencies.systemContext
 * @param {{ forHome: Function, lease: Function, forget: Function }} dependencies.schedule the layers' schedule (layerSchedule.js)
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone
 * @param {object} dependencies.auditEvents the audit_events handle: the deleted records' Activity entries go with them
 */
export function createAccountLayers({ anyapi, gate, registry, connected, systemContext, schedule, homeZone, auditEvents }) {
  /**
   * Every record of `table` a where matches, put-away ones too, PAGE_MAX a read in id order, as a script's records are
   * shaped (by field key).
   */
  async function everyRecord(api, table, where, params) {
    const compiled = whereFor(table, where, params);
    const rows = [];
    for (let after = null; ;) {
      const page = { size: PAGE_MAX, ...(after ? { after: `id:${after}` } : {}) };
      const { data } = await api.resources[table.id].query({ queryParams: { sort: ["id"], page } }, { where: compiled, includeObsolete: true });
      rows.push(...data.map((row) => scriptRecord(table, row)));
      if (data.length < PAGE_MAX) return rows;
      after = rows.at(-1).id;
    }
  }

  /** Records of `table` deleted for good, with their Activity entries, PAGE_MAX a statement. */
  async function deleteRecords(api, table, ids, options) {
    for (let start = 0; start < ids.length; start += PAGE_MAX) {
      const batch = ids.slice(start, start + PAGE_MAX);
      await api.resources[table.id].deleteMany({ ids: batch, returning: "none", missing: "skip" }, { includeObsolete: true });
      await auditEvents.deleteWhere({ tableId: table.id, recordIds: batch }, { ...options, returning: "none" });
    }
  }

  /**
   * Forgets what a home kept of an account that goes: each calendar and address book linked through it unlinked (a
   * calendar's provider asked to stop its notices, as the person who linked it, while the account can still ask) and
   * taken off the schedule, and everything kept from it deleted. Takes each one's sync lease while it does, so no sync
   * of it starts meanwhile; one already under way isn't waited for (an account's removal never waits on a sync), but
   * writes no page once the calendar or book is gone, which goes first. An app with no calendars or books, or an account
   * with no address, reads nothing. Answers how many calendars and books went, and how many of their records.
   * @param {string} homeId
   * @param {{ pluginId: string, label: string | null }} account
   * @returns {Promise<{ calendars: number, books: number, records: number }>}
   */
  async function forgetAccount(homeId, { pluginId, label }) {
    const gone = { calendars: 0, books: 0, records: 0 };
    const kinds = KINDS.map((kind) => ({ ...kind, names: namesOf(kind.providers, pluginId) })).filter((kind) => kind.names.length);
    const address = String(label || "").trim().toLowerCase();
    if (!kinds.length || !address) return gone;
    const options = { context: systemContext("forget the calendars and address books linked through an account that goes, with what was kept of them").forWorkspace(String(homeId)) };
    const tables = await registry.loadTables(options);
    const tableOf = (key) => tables.find((entry) => !entry.obsolete && entry.key === key) || null;
    const api = await anyapi.instanceFor(String(homeId), tables);
    for (const kind of kinds) {
      const [table, links, kept] = [tableOf(kind.table), tableOf(kind.links), tableOf(kind.kept)];
      if (!table) continue;
      const params = Object.fromEntries(kind.names.map((name, index) => [`p${index}`, name]));
      const where = `=${kind.names.map((_name, index) => `provider == params.p${index}`).join(" || ")}`;
      const ofAccount = (row) => accountKeyOf(row.account).trim().toLowerCase() === address;
      const linked = (await everyRecord(api, table, where, params)).filter(ofAccount);
      for (const row of linked) {
        const release = await schedule.lease(String(homeId), kind.kind, row.id);
        try {
          if (kind.kind === "calendars") await stopNotices(homeId, row, tables, options);
          // The calendar or book itself first: a sync already under way writes a page only while it is there
          // (calendarSync.js, contactsSync.js), so what it wrote before is in the links read next.
          await deleteRecords(api, table, [row.id], options);
          await schedule.forget(String(homeId), kind.kind, row.id);
          const linkRows = links ? await everyRecord(api, links, `=${kind.linkField} == params.id`, { id: row.id }) : [];
          const keptIds = [...new Set(linkRows.map((link) => link[kind.keptField]).filter(Boolean).map(String))];
          if (kept) await deleteRecords(api, kept, keptIds, options);
          if (links) await deleteRecords(api, links, linkRows.map((link) => link.id), options);
          gone.records += (kept ? keptIds.length : 0) + linkRows.length;
          gone[kind.kind === "calendars" ? "calendars" : "books"] += 1;
        } finally {
          await release?.();
        }
      }
    }
    return gone;
  }

  /** A calendar's provider asked to stop sending its changes, as the calendar layer stops them, as whoever linked it. */
  async function stopNotices(homeId, calendar, tables, options) {
    if (!calendar.channel_id) return;
    const ctx = { options, actor: { type: "system", id: null, name: "Calendars" }, via: { kind: "layer" }, person: calendar.linked_by || null };
    const ask = layerAsk({ connected, systemContext }, {
      workspaceId: String(homeId),
      actorOf: (owner) => owner.linked_by || "",
      providers: CALENDAR_PROVIDERS,
      missing: "no one is kept as the person who linked it"
    });
    const layer = createCalendarSync({
      rec: layerRecords(gate, ctx, tables),
      ask,
      notices: { address: async () => "", token: () => "" },
      schedule: schedule.forHome(String(homeId), "calendars"),
      zone: () => homeZone.zoneOf(options)
    });
    await layer.stopListening(calendar);
  }

  return Object.freeze({ forgetAccount });
}
