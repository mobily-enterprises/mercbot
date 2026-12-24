import { createHash, timingSafeEqual } from "node:crypto";
import { LONGTEXT_MAX, TEXT_MAX } from "../shared/formulas.js";
import { NOT_ALLOWED } from "./scriptConnected.js";
import { isRefusal } from "./validate.js";
import { refused } from "./hostRefusal.js";

// The calendar layer (D-246): a home's calendars kept in sync with Google or Outlook, for every app that uses the home's
// shared calendars, events and calendar_events tables (packages/apps/catalog). Ported from the Calendar app's own
// scripts (D-214, D-215), whose rules it keeps: a calendar's changes come a page at a time from its cursor, each event
// made, changed or cancelled here by its calendar and id; an event whose version is the one kept is left alone, so a
// change made here coming back changes nothing; an all-day event keeps its day at midday UTC and says it's all day
// (`all_day`, which the Calendar app adds to the home's events): midday UTC is that day only from UTC-12 to UTC+12, so
// the screens place an all-day event by its UTC date, never by its moment in the home's time zone (east of UTC+12 that's
// the next day); a linked event changes in its provider first, and here only once the provider took it. Each provider
// answers in the same shapes (calendarTools.js `calendar_info`), asked by the action ids its app offers apps
// (`calendar_info.changes` and the rest), so nothing here knows Google from Outlook but its name.

/** A calendar's provider, by the `provider` its record keeps, as the connected app it is. */
export const CALENDAR_PROVIDERS = Object.freeze({ Google: "google-calendar", Outlook: "outlook", CalDAV: "caldav", "Calendar feed": "ics-feed" });
/** The providers whose calendars are only read here: a feed is changed where it's published. */
export const READ_ONLY = Object.freeze(["Calendar feed"]);
export const READ_ONLY_WORDS = "This event comes from a calendar feed, which is read-only here: it changes where the feed is published.";
/** A calendar as a sentence names it, by its provider. */
const CALENDAR_WORDS = Object.freeze({ Google: "Google Calendar", Outlook: "Outlook Calendar", CalDAV: "the CalDAV calendar", "Calendar feed": "the calendar feed" });
export const calendarWords = (calendar) => CALENDAR_WORDS[calendar.provider] || CALENDAR_WORDS.Google;
export const capitalised = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;
/** The provider names a calendar is linked by. */
export const LINKED = Object.freeze(Object.keys(CALENDAR_PROVIDERS));
/**
 * A read of the rows linked to a provider of `names` (a layer's own list), as a script's `records.list` takes it.
 * @param {readonly string[]} names
 */
export const linkedWhere = (names) => ({
  where: `=${names.map((_name, index) => `provider == params.p${index}`).join(" || ")}`,
  params: Object.fromEntries(names.map((name, index) => [`p${index}`, name]))
});
const LINKED_CALENDARS = linkedWhere(LINKED);
/**
 * The id a calendar feed's calendar and events are named by: made from its link, the feed's secret, which never reaches
 * the home's people in a picker or in its events' ids (the Data tab shows them). The feed provider names them by it
 * (icsApps.js), and a feed linked by its link before is matched in the picker by it.
 */
export const feedIdOf = (link) => `feed:${createHash("sha256").update(String(link)).digest("base64url").slice(0, 22)}`;
/**
 * An account's name as a picker matches linked rows by it: its address, the title's last part ("Work · pat@example.com"
 * or "Google Contacts: pat@example.com"), which a rename in Connect apps never changes.
 */
export function accountKeyOf(account) {
  const text = String(account || "");
  const last = text.includes(" · ") ? text.slice(text.lastIndexOf(" · ") + 3) : text;
  return last.includes(": ") ? last.slice(last.lastIndexOf(": ") + 2) : last;
}
/** The id the picker lists a linked calendar by: a feed linked by its link before, by the id made from it. */
const listedIdOf = (calendar) => (READ_ONLY.includes(calendar.provider) && /^https:\/\//u.test(String(calendar.external_id)) ? feedIdOf(calendar.external_id) : calendar.external_id);
/** A calendar's colour as a link keeps it: a #-code of 3, 6 or 8 hex digits. */
const COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;
/** What an unlinked calendar or address book is kept as: the home's own, its account and id kept. */
export const UNLINKED = "This app";
/**
 * The read of the calendar or book a link takes up: the one linked to that provider's account and id, or the one that was
 * and was unlinked, whose events' or contacts' links then count again, so linking again never brings in a second copy.
 */
export const takenUp = Object.freeze({
  where: "=provider == params.provider && account == params.account && external_id == params.id"
    + " || provider == params.unlinked && account == params.account && external_id == params.id"
});
/**
 * A link's claim on the schedule (layerSchedule.js lease), by its provider, account and id there: two links of one
 * calendar or book at once (two members, a bot and a part, on two servers) are taken one at a time, so the second never
 * makes a second calendar or book (D-15). A record id no record has: its row is let go of and taken off the schedule
 * once the link has looked and made, and one a stopped server left leaves at its turn (no such record).
 */
export const linkingOf = (provider, account, externalId) =>
  `linking:${createHash("sha256").update(`${provider}\n${account}\n${externalId}`).digest("base64url")}`;
/**
 * Works on a calendar or book being linked while holding its link's claim (linkingOf); held by another link, refused in
 * words (`what`: "calendar" or "address book").
 */
export async function whileLinking(schedule, claim, what, work) {
  const release = await schedule.lease(claim);
  if (!release) throw refused(`This ${what} is being linked by someone else right now: try again in a moment.`);
  try {
    return await work();
  } finally {
    await release();
    await schedule.forget(claim);
  }
}
/** The most rows one read answers (a script's records.list, and the layer's own reads, layerAccess.js). */
const PAGE = 100;
/** The series one read of their links names (closeSeries): a page's, a page of CalDAV objects naming one each. */
const SERIES_READ = 50;

/**
 * Every row a read matches, a page at a time: a read answers at most PAGE rows, so a read the caller takes as whole
 * (a series' links, the home's linked calendars) reads on until a page comes short.
 * @param {Function} rec the home's records
 * @param {string} table
 * @param {{ where: string, params?: object }} query
 */
export async function everyRow(rec, table, query) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const found = await rec("list", table, { ...query, limit: PAGE, page });
    rows.push(...found);
    if (found.length < PAGE) return rows;
  }
}

const DAY_MS = 86400000;
/** What a whole read leaves as the version of each link it hasn't read again yet: no provider's version is ever this. */
export const UNSEEN = "(not read again yet)";
/**
 * The days a provider's whole read covers, from the moment it ends (googleApps.js reads from 30 days back with no end;
 * microsoftApps.js from 30 back to 730 ahead), each kept well inside its end: a linked event starting within them that
 * the whole read didn't bring is gone there. A provider not named keeps its own way (CalDAV's and a feed's series are
 * closed by the span they were read for, closeSeries).
 */
const WHOLE_READ = Object.freeze({ Google: Object.freeze({ back: 29, ahead: null }), Outlook: Object.freeze({ back: 29, ahead: 700 }) });
const HOUR_MS = 3600000;
const midday = (day) => `${day}T12:00:00.000Z`;
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
/** A moment as providers take it: whole and in UTC, so no time zone moves it (D-215). */
const utc = (value) => new Date(value).toISOString().replace(/\.\d{3}Z$/u, "Z");
/** A provider's refusal in words, for the person: its error without its last full stop. */
export const why = (answer) => String(answer?.error || "no answer").replace(/[.\s]+$/u, "");
// The connected apps' refusals that are Mercbot's own (an app this copy doesn't have, an action its app doesn't offer,
// an input the part got wrong, a failure on its side), which Connect can't mend.
const MERCBOT_SIDE = new Set(["apps_connected_unknown", "apps_connected_no_action", "apps_connected_input_invalid", "apps_connected_failed"]);
/**
 * A provider a picker couldn't read, with why: one the app may not use yet (`notAllowed`), and one whose refusal is
 * Mercbot's own (`mercbotSide`), each said as such, so a part offers Connect only where connecting could help (bug 71).
 * @param {string} provider
 * @param {{ error?: string, code?: string } | null} answer
 */
export const providerProblem = (provider, answer) => ({
  provider,
  problem: why(answer),
  notAllowed: answer?.code === NOT_ALLOWED,
  ...(MERCBOT_SIDE.has(answer?.code) ? { mercbotSide: true } : {})
});
/**
 * Works on a page a sync read (`apply`), or, when the home refuses it (an app's rule on saving, a check of a field), says
 * so as the calendar's or book's problem: `stopped(words)` keeps it on the row and answers the sync. Its place stays
 * where it was, so the next turn tries the page again, and the row says why it isn't coming in rather than reading on
 * for ever. The server's own failures stay themselves.
 * @param {() => Promise<any>} apply
 * @param {string} what the records the home didn't take ("events", "contacts")
 * @param {(why: string) => Promise<any>} stopped
 */
export async function appliedOr(apply, what, stopped) {
  try {
    return { applied: await apply() };
  } catch (error) {
    if (!isRefusal(error)) throw error;
    return { stopped: await stopped(`the home didn't take one of its ${what} (${why({ error: error.message })})`) };
  }
}
/**
 * What a provider's answer to a change means here: null when it took it, else the person's words for why not, the
 * calendar or book named (`name`, "Google Calendar"), `done` saying what didn't happen and `waiting` what waits for a yes.
 */
export function refusalWords(answer, name, done, waiting) {
  if (answer?.status === "done") return null;
  const named = capitalised(name);
  return answer?.status === "waiting_for_approval" ? `${named} is waiting for your yes, so ${waiting}.` : `${named} ${done}`;
}
/**
 * A calendar of an account as the picker shows it: its calendar here when it is linked, with how its sync stands (last
 * synced, whether its provider's notices come, its problems), or none.
 */
const linkedState = (calendar, keeperOf = () => ({})) => ({
  linked: calendar ? calendar.id : null,
  status: calendar
    ? {
        synced: calendar.synced || null,
        live: Boolean(calendar.channel_id),
        problem: calendar.problem || "",
        liveProblem: calendar.live_problem || "",
        eventsIn: Number(calendar.events_in || 0),
        newEvents: Boolean(calendar.new_events),
        ...keeperOf(calendar)
      }
    : null
});

/**
 * The linked rows a picker's providers didn't list (its provider no longer answers for the person, or its account no
 * longer lists it, or it's another's the person can't reach), still listed so they can be seen and unlinked: under their
 * provider's problem (`problems[].<listKey>`) when it has one, else with the rest (`listed`), each as `entryOf` makes it.
 * @param {object[]} rows the linked rows not listed
 * @param {object[]} listed the picker's entries
 * @param {Array<{ provider: string }>} problems the picker's problems
 * @param {string} listKey "calendars" or "books"
 * @param {(row: object) => object} entryOf
 */
export function listUnlisted(rows, listed, problems, listKey, entryOf) {
  for (const row of rows) {
    const problem = problems.find((entry) => entry.provider === row.provider);
    if (problem) (problem[listKey] ||= []).push(entryOf(row));
    else listed.push(entryOf(row));
  }
}

/** Whether a notice's token is the one sealed for its calendar, compared in constant time (as layerSchedule.js's seal). */
function sealedAs(given, expected) {
  const [a, b] = [Buffer.from(String(given)), Buffer.from(String(expected))];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A record's JSON text, read; anything else is nothing. */
const parsed = (text) => {
  try {
    const value = JSON.parse(String(text || "{}"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

/** Where an event sits here: a timed one at its moments, an all-day one on its day (its last day, not the day after). */
export function placed(event) {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(String(event.start))) {
    const last = event.end ? dayBefore(event.end) : event.start;
    return { starts: midday(event.start), ends: midday(last < event.start ? event.start : last), allDay: true, day: event.start };
  }
  const ends = event.end ? new Date(event.end).toISOString() : null;
  return { starts: new Date(event.start).toISOString(), ends, allDay: false, day: null };
}

/**
 * The home's time zone as a calendar's changes are asked with it (`zone`): a CalDAV calendar's or a feed's floating
 * times ("9am") are read in it, not on the server's clock (2026-12-06).
 * @param {() => Promise<string>} zone
 */
const zoneInput = async (zone) => ({ timezone: await zone() });

/**
 * A sync's page written (`apply`) only while its calendar or book (`owner`, as the sync read it) is still linked to its
 * account, read under its row lock in the page's transaction: one unlinked, or deleted with its account (D-315,
 * accountLayers.js), while the page was being read takes nothing of it, and the sync stops (null).
 * @param {Function} rec
 * @param {"calendars" | "address_books"} table
 * @param {{ id: string, account: string }} owner
 * @param {readonly string[]} linked the provider names it is linked by
 * @param {() => Promise<any>} apply
 */
export async function whileLinked(rec, table, owner, linked, apply) {
  // Under its row lock: forgetting an account deletes the row first, so it waits for this page, then finds what it wrote.
  const held = await rec("get", table, owner.id, { lock: true });
  return held && linked.includes(held.provider) && held.account === owner.account ? apply() : null;
}

/** Many records written together through `rec`, at most PAGE a call (the gate's own most). */
export const chunked = (rec) => async (operation, table, list) => {
  const done = [];
  for (let start = 0; start < list.length; start += PAGE) done.push(...await rec(operation, table, list.slice(start, start + PAGE)));
  return done;
};

/**
 * Events written with whether each is all day, where the home's events say so: the Calendar app adds the field, and a home
 * without that app (a calendar linked from a chat) hasn't it. Taken as so until a write is refused for it, then written
 * without it from then on. `inChunks(operation, table, list)` is the layer's many-records write.
 */
function allDayWriter(inChunks) {
  let allDayKept = true;
  const without = ({ all_day: _allDay, ...values }) => values;
  return {
    /** An event's values with whether it's all day, where the home's events keep that. */
    withAllDay: (values, allDay) => (allDayKept ? { ...values, all_day: allDay } : values),
    /** Events made or changed as inChunks does; refused for all_day (the home's events lack it), written again without it. */
    async writeEvents(operation, list) {
      try {
        return await inChunks(operation, "events", list);
      } catch (error) {
        if (!(allDayKept && error?.code === "apps_record_field_unknown" && error?.params?.field === "all_day")) throw error;
        allDayKept = false;
        return inChunks(operation, "events", list.map((entry) => (operation === "updateMany" ? { ...entry, values: without(entry.values) } : without(entry))));
      }
    }
  };
}

/** An event's values once `input` (title, times, notes) is applied to it as kept here (`event`, by key). */
const changedOf = (event, input) => ({
  title: String(input.title ?? event.title),
  starts: input.starts || event.starts,
  ends: input.ends || event.ends,
  notes: input.notes ?? event.notes
});

/** Why a change to an event can't be made, in the person's words, or null: `linked` its link and calendar, or none. */
function changeProblem(event, values, linked) {
  if (!values.title.trim()) return "An event needs a title.";
  if (values.ends && values.starts && new Date(values.ends) < new Date(values.starts)) return "It can't end before it starts.";
  if (linked && READ_ONLY.includes(linked.calendar.provider)) return READ_ONLY_WORDS;
  if (linked?.link.all_day && (String(values.starts) !== String(event.starts) || String(values.ends ?? "") !== String(event.ends ?? ""))) {
    return `This all-day event's days change in ${calendarWords(linked.calendar)}; here you can change its title and notes.`;
  }
  return null;
}

/**
 * @param {object} dependencies
 * @param {(operation: "get" | "list" | "create" | "update", table: string, ...args: unknown[]) => Promise<any>} dependencies.rec
 *   the home's records, as a script's `records` reads and writes them
 * @param {(calendar: { provider: string, account: string }, action: string, input: object) => Promise<any>} dependencies.ask
 *   the calendar's provider, through the connected app of its account; a refusal comes as `{ error }`
 * @param {{ address: (provider: string, calendarId: string) => Promise<string>, token: (calendarId: string) => string }} dependencies.notices
 *   the webhook address a provider's notices go to, and the token each notice about a calendar must carry: sealed by the
 *   server from the calendar's id, never kept anywhere a person or a script reads it
 * @param {{ pages: number, pageSize: number }} [dependencies.budget] how much one sync of a notice or a catch-up reads
 * @param {{ note: (calendar: object) => Promise<void>, forget: (calendarId: string) => Promise<void> }} dependencies.schedule
 *   the platform's schedule (layerSchedule.js, D-254), told of each calendar linked, kept current or unlinked
 * @param {() => Date} [dependencies.now]
 * @param {() => Promise<string>} dependencies.zone the home's time zone (homeZone.js zoneOf), which a calendar's changes
 *   are read in (zoneInput): every layer has its home's, so none reads them on the server's clock
 * @param {(work: () => Promise<any>) => Promise<any>} [dependencies.together] runs a page's writes in one transaction
 *   (layerAccess.js inOneTransaction), so a page is applied whole or not at all: never its events made and their links
 *   not, which its next read would make again
 */
export function createCalendarSync({
  rec, ask, notices, schedule, budget = { pages: 4, pageSize: 50 }, now = () => new Date(), zone, together = (work) => work()
}) {
  const providerName = (calendar) => (LINKED.includes(calendar.provider) ? calendar.provider : "Google");

  const inChunks = chunked(rec);
  const { withAllDay, writeEvents } = allDayWriter(inChunks);

  /**
   * One page of a calendar's events applied here: each made, changed or cancelled by its id, the page's links read in one
   * call and its writes made together, in one transaction (`together`, so its new events and their links are kept both
   * or neither). Answers how many changed, and `live` (its events in the page), `made` and `gone` (here).
   */
  async function applyPage(calendar, events) {
    const ids = events.map((event) => String(event.id));
    const byIds = "=calendar == params.calendar && external_id in params.ids";
    const found = [];
    for (let start = 0; start < ids.length; start += PAGE) {
      const chunk = ids.slice(start, start + PAGE);
      found.push(...await rec("list", "calendar_events", { where: byIds, params: { calendar: calendar.id, ids: chunk }, limit: PAGE }));
    }
    const links = new Map(found.map((link) => [link.external_id, link]));
    const eventChanges = [];
    const linkChanges = [];
    const toMake = [];
    let changed = 0;
    let cancelled = 0;
    for (const event of events) {
      const link = links.get(String(event.id));
      if (link && link.version === event.etag) continue;
      if (event.cancelled) {
        // Cancelled here once: its link takes the cancel's version, so a read bringing it again skips it. One nothing
        // here links to changes nothing.
        if (link) {
          eventChanges.push({ id: link.event, values: { status: "Cancelled" } });
          linkChanges.push({ id: link.id, values: { version: event.etag } });
          cancelled += 1;
          changed += 1;
        }
      } else {
        changed += 1;
        const where = placed(event);
        // A title or notes longer than the home's fields hold (a CalDAV server's description has no limit) come in cut.
        const values = withAllDay({ title: String(event.title || "(no title)").slice(0, TEXT_MAX), starts: where.starts, ends: where.ends, notes: String(event.description || "").slice(0, LONGTEXT_MAX) }, where.allDay);
        const kept = { version: event.etag, all_day: where.allDay, day: where.day };
        if (link) {
          eventChanges.push({ id: link.event, values });
          linkChanges.push({ id: link.id, values: { ...kept, changed_here: false } });
        } else {
          toMake.push({ event, values, kept });
        }
      }
    }
    if (eventChanges.length) await writeEvents("updateMany", eventChanges);
    if (linkChanges.length) await inChunks("updateMany", "calendar_events", linkChanges);
    const made = toMake.length ? await writeEvents("createMany", toMake.map(({ values }) => ({ ...values, status: "Confirmed" }))) : [];
    if (made.length) {
      const links = toMake.map(({ event, kept }, index) => ({
        event: made[index].id, calendar: calendar.id, external_id: String(event.id), ...kept
      }));
      await inChunks("createMany", "calendar_events", links);
    }
    const closed = await closeSeries(calendar, events);
    // What the page changed, and for the calendar's count: its events there, those new here and those cancelled here.
    const live = events.filter((event) => !event.cancelled).length;
    return { changed: changed + closed, live, made: toMake.length, gone: cancelled + closed };
  }

  /**
   * The links kept for a page's series (closeSeries): each series' own (its id) and its occurrences' (`<id>#…`), read
   * together, SERIES_READ series a read, never a read a series (a CalDAV page names a series per object). Answers a Map of
   * series id → its links.
   */
  async function seriesLinks(calendar, seriesIds) {
    const linksOf = new Map(seriesIds.map((id) => [id, []]));
    for (let start = 0; start < seriesIds.length; start += SERIES_READ) {
      const chunk = seriesIds.slice(start, start + SERIES_READ);
      const prefixes = chunk.map((_id, index) => ` || external_id.startsWith(params.s${index})`).join("");
      const params = { calendar: calendar.id, ids: chunk, ...Object.fromEntries(chunk.map((id, index) => [`s${index}`, `${id}#`])) };
      for (const link of await everyRow(rec, "calendar_events", { where: `=calendar == params.calendar && (external_id in params.ids${prefixes})`, params })) {
        const external = String(link.external_id || "");
        // Its series: its own id, or what comes before any of its "#"s.
        const named = [external, ...[...external.matchAll(/#/gu)].map((found) => external.slice(0, found.index))];
        for (const id of new Set(named)) linksOf.get(id)?.push(link);
      }
    }
    return linksOf;
  }

  /**
   * A repeating event from a server keeping it as one object (CalDAV, docs/providers.md): its occurrences come together,
   * each naming its `series` (the object's id) and the `span` they were read for. An occurrence kept here for that series,
   * within the span, that didn't come is gone there, and cancelled here; one outside the span is left as it is. A series
   * removed comes as one cancelled event whose id is the series': every occurrence kept for it is cancelled. The page's
   * series' links are read together (seriesLinks), the gone ones' events a hundred a read, and they are cancelled and
   * unlinked together: a few calls a page, however many series or occurrences it holds. Answers how many were cancelled.
   */
  async function closeSeries(calendar, events) {
    const series = new Map();
    for (const event of events.filter((entry) => entry.series)) {
      const one = series.get(String(event.series)) || { ids: new Set(), span: event.span || null, removed: false };
      one.ids.add(String(event.id));
      if (event.cancelled && String(event.id) === String(event.series)) one.removed = true;
      series.set(String(event.series), one);
    }
    if (!series.size) return 0;
    const linksOf = await seriesLinks(calendar, [...series.keys()]);
    // Each gone link once, with what it's judged by: its series' span, or the series removed.
    const gone = new Map();
    for (const [id, { ids, span, removed }] of series) {
      for (const link of linksOf.get(id)) {
        const isGone = link.external_id && (removed || !ids.has(link.external_id));
        if (isGone && !gone.get(link.id)?.removed) gone.set(link.id, { link, span, removed });
      }
    }
    if (!gone.size) return 0;
    const startsOf = new Map();
    const eventIds = [...gone.values()].map(({ link }) => String(link.event));
    for (let start = 0; start < eventIds.length; start += PAGE) {
      const shown = await rec("list", "events", { where: "=id in params.ids", params: { ids: eventIds.slice(start, start + PAGE) }, limit: PAGE });
      for (const event of shown) startsOf.set(String(event.id), event.starts);
    }
    const closing = [...gone.values()].filter(({ link, span, removed }) => {
      const starts = Date.parse(startsOf.get(String(link.event)) || "");
      return removed || !span || (starts >= Date.parse(span.from) && starts <= Date.parse(span.to));
    }).map(({ link }) => link);
    if (!closing.length) return 0;
    await inChunks("updateMany", "events", closing.map((link) => ({ id: link.event, values: { status: "Cancelled" } })));
    await inChunks("updateMany", "calendar_events", closing.map((link) => ({ id: link.id, values: { external_id: "", changed_here: false } })));
    return closing.length;
  }

  /**
   * A calendar brought up to date, at most `pages` pages of `pageSize` events (D-215, amended): from the page it stopped
   * at, else its cursor (everything again when the provider forgot it). It stops with its place kept, and the next sync
   * carries on. Answers `{ changed, done, total }`, or with `problem` when the provider refused, which the calendar keeps.
   */
  async function sync(calendarId, { pages = 4, pageSize = 50 } = {}) {
    // One sync of a calendar at a time, whatever asks it and on whichever server (D-15): its link's lease, let go of at
    // the end. One finding it held reads nothing and changes nothing (`busy`): the other is reading it.
    const release = await schedule.lease(String(calendarId));
    if (!release) {
      const held = await rec("get", "calendars", calendarId);
      return { changed: 0, done: false, total: Number(held?.events_in || 0), busy: true };
    }
    try {
      return await syncHeld(calendarId, { pages, pageSize });
    } finally {
      await release();
    }
  }

  /**
   * The days a provider's whole read covers (WHOLE_READ), now, as a where over events' `starts`: from its first day, and
   * to its last when it has one.
   */
  function coveredWhere(covered) {
    const at = now().getTime();
    const from = new Date(at - covered.back * DAY_MS).toISOString();
    if (covered.ahead === null) return { where: "starts >= params.from", params: { from } };
    return { where: "starts >= params.from && starts <= params.to", params: { from, to: new Date(at + covered.ahead * DAY_MS).toISOString() } };
  }

  /**
   * Before a whole read, each linked event of a provider whose whole read covers known days, starting within them, is
   * marked as not read again yet (UNSEEN): the read gives each it brings its version again, so the ones still marked when
   * it ends are gone there. An older one, which the read never brings again, is left as it is (never marked and written
   * over at every whole read). The calendar's own live links are read first, then their events within the days a hundred
   * at a time, so the cost is this calendar's, never the home's other events'.
   */
  async function markUnseen(calendar) {
    const covered = WHOLE_READ[calendar.provider];
    if (!covered) return;
    const linked = await everyRow(rec, "calendar_events", {
      where: "=calendar == params.calendar && external_id != params.none", params: { calendar: calendar.id, none: "" }
    });
    const days = coveredWhere(covered);
    const within = new Set();
    for (let start = 0; start < linked.length; start += PAGE) {
      const ids = linked.slice(start, start + PAGE).map((link) => String(link.event));
      const shown = await rec("list", "events", { where: `=id in params.ids && ${days.where}`, params: { ids, ...days.params }, limit: PAGE });
      for (const event of shown) within.add(String(event.id));
    }
    const marked = linked.filter((link) => within.has(String(link.event)));
    if (marked.length) await inChunks("updateMany", "calendar_events", marked.map((link) => ({ id: link.id, values: { version: UNSEEN } })));
  }

  /**
   * A whole read ended: each linked event it didn't bring again, starting within the days it covers, is cancelled here
   * and no longer linked (an event deleted there while its place was forgotten, or while it was unlinked). Reads its
   * marked links, and their events within those days, a hundred at a time, and writes them together. Answers how many.
   */
  async function closeUnseen(calendar) {
    const covered = WHOLE_READ[calendar.provider];
    if (!covered) return 0;
    const linked = await everyRow(rec, "calendar_events", { where: "=calendar == params.calendar && version == params.unseen", params: { calendar: calendar.id, unseen: UNSEEN } });
    const days = coveredWhere(covered);
    const within = new Set();
    for (let start = 0; start < linked.length; start += PAGE) {
      const ids = linked.slice(start, start + PAGE).map((link) => String(link.event));
      const shown = await rec("list", "events", { where: `=id in params.ids && ${days.where}`, params: { ids, ...days.params }, limit: PAGE });
      for (const event of shown) within.add(String(event.id));
    }
    const gone = linked.filter((link) => within.has(String(link.event)));
    if (!gone.length) return 0;
    await inChunks("updateMany", "events", gone.map((link) => ({ id: link.event, values: { status: "Cancelled" } })));
    await inChunks("updateMany", "calendar_events", gone.map((link) => ({ id: link.id, values: { external_id: "", changed_here: false } })));
    return gone.length;
  }

  async function syncHeld(calendarId, { pages, pageSize }) {
    // Its row first, so a second sync of it in a run at the same moment waits for this one and reads the links it made.
    await rec("update", "calendars", calendarId, { sync_started: now().toISOString() });
    const calendar = await rec("get", "calendars", calendarId);
    if (!calendar || !LINKED.includes(calendar.provider)) return { changed: 0, done: true, total: 0, unlinked: true };
    let cursor = calendar.cursor || "";
    let page = calendar.page_cursor || "";
    let changed = 0;
    // Its count of events: a whole read (no cursor) counts what is there, from nothing at its first page; a read of the
    // changes adds the events new here and takes off the ones cancelled, so a change or a read again counts none twice.
    let count = !cursor && !page ? 0 : Number(calendar.events_in || 0);
    const total = () => count;
    if (!cursor && !page) await markUnseen(calendar);
    const changes = async () => ask(calendar, "calendar_info.changes", { calendarId: calendar.external_id, syncToken: cursor, pageToken: page, pageSize, ...(await zoneInput(zone)) });
    for (let read = 0; read < pages; read += 1) {
      let answer = await changes();
      if (answer?.expired) {
        cursor = "";
        page = "";
        count = 0;
        await markUnseen(calendar);
        answer = await changes();
      }
      const stop = async (words) => {
        const problem = `Syncing with ${providerName(calendar)} ${words}. It's tried again every 15 minutes.`;
        await rec("update", "calendars", calendar.id, { problem });
        return { changed, done: false, total: total(), problem };
      };
      if (!answer || answer.error) return stop(`failed: ${why(answer)}`);
      const taken = await appliedOr(() => together(() => whileLinked(rec, "calendars", calendar, LINKED, () => applyPage(calendar, answer.events || []))), "events", (words) => stop(`stopped: ${words}`));
      if (taken.stopped) return taken.stopped;
      if (!taken.applied) return { changed, done: true, total: 0, unlinked: true };
      const { applied } = taken;
      changed += applied.changed;
      count = Math.max(0, count + (cursor ? applied.made - applied.gone : applied.live));
      if (!answer.nextPageToken) {
        // A whole read ended (no place to read the changes from): what it didn't bring again is gone there.
        if (!cursor) changed += await closeUnseen(calendar);
        await rec("update", "calendars", calendar.id, { cursor: answer.syncToken || cursor, page_cursor: "", events_in: total(), synced: now().toISOString(), problem: "" });
        return { changed, done: true, total: total() };
      }
      page = answer.nextPageToken;
    }
    await rec("update", "calendars", calendar.id, { cursor, page_cursor: page, events_in: total(), problem: "" });
    return { changed, done: false, total: total() };
  }

  /**
   * The provider asked to send a calendar's changes to the home's webhook (D-213), its old channel stopped first, so none
   * is left open. Its problem is its own (`live_problem`), so a sync never clears it, nor this a sync's. Answers whether
   * the provider agreed.
   */
  async function listen(calendar) {
    await stopListening(calendar);
    const address = await notices.address(calendar.provider, calendar.id);
    const channelId = `cal-${calendar.id}-${now().getTime()}`;
    const channelToken = notices.token(calendar.id);
    const watch = await ask(calendar, "calendar_info.watch", { calendarId: calendar.external_id, address, channelId, channelToken });
    // A server with no live notices (CalDAV) says so plainly: its changes come every 15 minutes, which is no problem.
    if (watch?.none) {
      await rec("update", "calendars", calendar.id, { channel_id: "", channel_resource: "", channel_ends: null, live_problem: "" });
      return false;
    }
    if (!watch || watch.error) {
      const problem = `${providerName(calendar)} won't send changes, so they come in every 15 minutes, and it's asked again within the hour: ${why(watch)}.`;
      await rec("update", "calendars", calendar.id, { channel_id: "", channel_resource: "", channel_ends: null, live_problem: problem });
      return false;
    }
    // Google names the channel by the id it was given, Graph by one of its own: either is the one a notice names.
    await rec("update", "calendars", calendar.id, { channel_id: watch.channelId || channelId, channel_resource: watch.resourceId || "", channel_ends: watch.ends || null, live_problem: "" });
    return true;
  }

  /** A calendar's channel stopped, as a courtesy: a provider that no longer answers (access taken back) changes nothing. */
  async function stopListening(calendar) {
    if (!calendar.channel_id) return;
    await ask(calendar, "calendar_info.stop", { channelId: calendar.channel_id, resourceId: calendar.channel_resource || calendar.channel_id }).catch(() => null);
  }

  /**
   * A calendar of a connected account linked (D-246): the home's calendar for it made, or the one it had taken up again,
   * the provider asked to send its changes, and its events read in, the first share now and the rest by the next syncs.
   * @param {{ provider: string, account: string, externalId: string, name: string, colour?: string, linkedBy?: string }} chosen
   */
  async function link({ provider, account, externalId, name, colour = "", linkedBy = "" }) {
    // Its colour is drawn as a style for every member who opens a picker: a #-code only, anything else none.
    const drawn = COLOUR.test(String(colour)) ? String(colour) : "";
    // Looked for and made under the link's claim, so a second link of it at once finds it (D-15).
    const calendar = await whileLinking(schedule, linkingOf(provider, account, externalId), "calendar", async () => {
      const [known] = await rec("list", "calendars", { ...takenUp, params: { provider, account, id: externalId, unlinked: UNLINKED }, limit: 1 });
      const values = { name, provider, account, external_id: externalId, colour: drawn, cursor: "", page_cursor: "", events_in: 0, problem: "", ...(linkedBy ? { linked_by: linkedBy } : {}) };
      const id = known ? known.id : (await rec("create", "calendars", values)).id;
      if (known) await rec("update", "calendars", id, values);
      const made = await rec("get", "calendars", id);
      await schedule.note(made);
      return made;
    });
    const id = calendar.id;
    await listen(calendar);
    return { calendar, read: await sync(id) };
  }

  /**
   * A calendar unlinked: its provider stops sending changes, and its events stay here as the home's own. Its events' links
   * stay as they are (a link counts only while its calendar is linked), so nothing is done event by event.
   */
  async function unlink(calendarId) {
    const calendar = await rec("get", "calendars", calendarId);
    if (!calendar) return false;
    await stopListening(calendar);
    await schedule.forget(calendar.id);
    await rec("update", "calendars", calendar.id, { provider: UNLINKED, cursor: "", page_cursor: "", channel_id: "", channel_resource: "", channel_ends: null, live_problem: "" });
    return true;
  }

  /** An event's link to its calendar, while that calendar is linked: `{ link, calendar }`, or none. */
  async function linkOf(eventId) {
    const [link] = await rec("list", "calendar_events", { where: "=event == params.id", params: { id: eventId }, limit: 1 });
    const calendar = link?.external_id && link.calendar ? await rec("get", "calendars", link.calendar) : null;
    return calendar && LINKED.includes(calendar.provider) ? { link, calendar } : null;
  }

  /**
   * Linked events changed together (D-214, a write-through of many, D-253): each in its provider first, one call each (a
   * provider takes an event's change on its own), then the ones it took written here together, a hundred a call, and then
   * the versions it gave, so a change coming back changes nothing (D-215); refused here (an app's rule), the versions stay
   * the events' own, and the next sync brings the provider's changes in. `items`: `{ event, link, calendar, input }` each,
   * as the caller read them (the event by key, its link, its linked calendar). The first one refused, or waiting for the
   * person's yes, stops the rest: those taken before it are written, and its words answered as `{ notify, waiting }`;
   * else `{ changed }`, how many.
   */
  async function changeEvents(items) {
    const events = [];
    const links = [];
    let stop = null;
    for (const { event, link, calendar, input } of items) {
      const values = changedOf(event, input);
      const problem = changeProblem(event, values, { link, calendar });
      if (problem) {
        stop = { notify: problem };
        break;
      }
      const answer = await ask(calendar, "change_calendar_event", {
        eventId: link.external_id,
        calendarId: calendar.external_id,
        // Its times are UTC moments, kept as such whatever the calendar's own zone.
        timezone: "UTC",
        title: values.title,
        ...(values.starts && !link.all_day ? { start: utc(values.starts) } : {}),
        ...(values.ends && !link.all_day ? { end: utc(values.ends) } : {}),
        description: String(values.notes || "")
      });
      const failed = answer?.error ? `: ${why(answer)}` : "";
      const refused = refusalWords(answer, calendarWords(calendar), `didn't take the change, so nothing changed${failed}.`, "nothing has changed here yet: it shows here once it has it");
      if (refused) {
        stop = { notify: refused, waiting: answer?.status === "waiting_for_approval" };
        break;
      }
      events.push({ id: String(event.id), values });
      links.push({ id: String(link.id), values: { version: String(answer.result?.etag || answer.result?.updated || link.version || ""), changed_here: true } });
    }
    await inChunks("updateMany", "events", events);
    await inChunks("updateMany", "calendar_events", links);
    return stop || { changed: events.length };
  }

  /**
   * An event changed (D-214): a linked one in its provider first, and here only once the provider made the change; when it
   * refuses, or waits for the person's yes, nothing changes here and `notify` says why.
   * @param {string} eventId
   * @param {{ title?: string, starts?: string, ends?: string, notes?: string }} input
   */
  async function changeEvent(eventId, input) {
    const event = await rec("get", "events", eventId);
    if (!event) return { notify: "That event is no longer here." };
    const values = changedOf(event, input);
    const problem = changeProblem(event, values, null);
    if (problem) return { notify: problem };
    const linked = await linkOf(eventId);
    if (!linked) {
      await rec("update", "events", eventId, values);
      return { notify: "Changed.", changed: true };
    }
    const answer = await changeEvents([{ event, ...linked, input }]);
    return answer.notify ? answer : { notify: `Changed here and in ${calendarWords(linked.calendar)}.`, changed: true };
  }

  /**
   * A new event made in the calendar chosen for new events (D-253), there first: answers `{ calendar, externalId,
   * version }` once the provider made it, `{ notify, waiting }` when it refused or waits for a yes, or null when no
   * linked calendar takes new events (the event stays the home's own). An all-day one, or one without a start, stays here.
   * @param {{ title?: string, starts?: string, ends?: string, notes?: string }} values
   */
  async function makeThere(values, chosen = undefined) {
    const calendar = chosen === undefined ? await newEventsCalendar(values) : chosen;
    if (!calendar) return null;
    const starts = utc(values.starts);
    const ends = values.ends ? utc(values.ends) : utc(Date.parse(values.starts) + HOUR_MS);
    const answer = await ask(calendar, "add_calendar_event", {
      calendarId: calendar.external_id,
      // Its times are UTC moments, kept as such whatever the calendar's own zone.
      timezone: "UTC",
      title: String(values.title || "(no title)"),
      start: starts,
      end: ends,
      description: String(values.notes || "")
    });
    const failed = answer?.error ? `: ${why(answer)}` : "";
    const refused = refusalWords(answer, calendarWords(calendar), `didn't take the new event, so nothing was added${failed}.`, "nothing has been added yet: it shows here once it has it");
    if (refused) return { notify: refused, waiting: answer?.status === "waiting_for_approval" };
    return { calendar, externalId: String(answer.result?.id || ""), version: String(answer.result?.etag || "") };
  }

  /** The linked calendar a new event (`values`, by key) goes to first, or null: none chosen, or the event has no start. */
  async function newEventsCalendar(values) {
    if (!values.starts) return null;
    const [calendar] = await rec("list", "calendars", { where: "=new_events == params.yes", params: { yes: true }, limit: 1 });
    return calendar && LINKED.includes(calendar.provider) ? calendar : null;
  }

  /**
   * The linked calendar new events go to (one for the home), or none when `calendarId` is empty; one that isn't a linked
   * calendar changes nothing. Who may choose is the caller's to check (scriptCalendars.js, layerLocks.js `keeperChooses`).
   */
  async function chooseNewEvents(calendarId) {
    const chosen = await rec("list", "calendars", { where: "=new_events == params.yes", params: { yes: true }, limit: 100 });
    const calendar = calendarId ? await rec("get", "calendars", String(calendarId)) : null;
    if (calendarId && (!calendar || !LINKED.includes(calendar.provider))) throw refused("That calendar isn't linked any more, so new events can't go to it.");
    if (calendar && READ_ONLY.includes(calendar.provider)) throw refused("A calendar feed is read-only here, so new events can't go to it.");
    const leaving = chosen.filter((entry) => String(entry.id) !== String(calendarId));
    for (const each of leaving) await rec("update", "calendars", each.id, { new_events: false });
    if (!calendar) return { newEvents: null };
    await rec("update", "calendars", calendar.id, { new_events: true });
    return { newEvents: calendar.id };
  }

  /** An event removed (D-214): a linked one deleted in its provider first, and cancelled here only once it was. */
  async function removeEvent(eventId) {
    const linked = await linkOf(eventId);
    if (linked && READ_ONLY.includes(linked.calendar.provider)) return { notify: READ_ONLY_WORDS };
    if (linked) {
      const { link, calendar } = linked;
      const answer = await ask(calendar, "delete_calendar_event", { eventId: link.external_id, calendarId: calendar.external_id, timezone: "UTC" });
      const refused = refusalWords(answer, calendarWords(calendar), `didn't remove it, so it's still here${answer?.error ? `: ${why(answer)}` : ""}.`, "it's still here: it goes once it has been removed there");
      if (refused) return { notify: refused, waiting: answer?.status === "waiting_for_approval" };
      await rec("update", "calendar_events", link.id, { external_id: "", changed_here: true });
    }
    await rec("update", "events", eventId, { status: "Cancelled" });
    return { notify: "Removed.", removed: true };
  }

  /**
   * Notices a provider sent the home's webhook (D-213), as their records keep them (`body` and `headers`, JSON text):
   * each calendar named syncs once, however many notices name it, and only when the notice carries the calendar's own
   * sealed token (Google's `x-goog-channel-token`, Graph's `clientState`); Google's first "sync" notice says nothing
   * changed. Answers `{ synced, refused }`, the calendars synced and the notices that proved nothing.
   * @param {Array<{ body?: string, headers?: string }>} rows
   */
  async function takeNotices(rows) {
    const named = new Map();
    let refused = 0;
    for (const row of rows) {
      const headers = parsed(row.headers);
      const body = parsed(row.body);
      if (headers["x-goog-channel-id"] && headers["x-goog-resource-state"] !== "sync") {
        named.set(`${headers["x-goog-channel-id"]}\n${headers["x-goog-channel-token"] || ""}`, headers["x-goog-channel-id"]);
      }
      for (const notice of Array.isArray(body.value) ? body.value : []) {
        named.set(`${notice.subscriptionId}\n${notice.clientState || ""}`, notice.subscriptionId);
      }
    }
    // The calendars the notices name, read together, a hundred channels a read, never one a notice.
    const channels = [...new Set(named.values())].map(String);
    const byChannel = new Map();
    for (let start = 0; start < channels.length; start += 100) {
      const ids = channels.slice(start, start + 100);
      for (const calendar of await rec("list", "calendars", { where: "=channel_id in params.ids", params: { ids }, limit: 100 })) byChannel.set(String(calendar.channel_id), calendar);
    }
    const synced = new Set();
    for (const [key, channelId] of named) {
      const calendar = byChannel.get(String(channelId));
      if (!calendar || !LINKED.includes(calendar.provider) || !sealedAs(key.split("\n")[1], notices.token(calendar.id))) {
        refused += 1;
        continue;
      }
      if (synced.has(calendar.id)) continue;
      synced.add(calendar.id);
      await sync(calendar.id, budget);
    }
    return { synced: [...synced], refused };
  }

  /**
   * One calendar kept current (D-254, the platform's schedule, and the catch-up): asked for its notices again when they
   * end within a day or were refused, then synced, for what no notice told; a calendar no longer linked answers
   * `{ unlinked }`. Its schedule is told of it, so one linked before the schedule joins it.
   * @param {string} calendarId
   */
  async function keepCurrent(calendarId) {
    const calendar = await rec("get", "calendars", String(calendarId));
    if (!calendar || !LINKED.includes(calendar.provider)) return { unlinked: true };
    await schedule.note(calendar);
    const ending = !calendar.channel_ends || Date.parse(calendar.channel_ends) < now().getTime() + DAY_MS;
    if (!calendar.channel_id || ending) await listen(calendar);
    return sync(calendar.id, budget);
  }

  /**
   * Every linked calendar kept current (each 15 minutes): the ones whose last sync started longest ago first, at most
   * `most` a run. By when a sync started, which each sets at once, not when one finished: a calendar whose syncs never
   * finish has no finish to sort by, and would sort last for good.
   */
  async function catchUp({ most = 3 } = {}) {
    const linked = await rec("list", "calendars", { ...LINKED_CALENDARS, sort: "sync_started", limit: most });
    for (const calendar of linked) await keepCurrent(calendar.id);
    return { synced: linked.map((calendar) => calendar.id) };
  }

  /**
   * The calendars of the home's connected Google, Outlook and CalDAV accounts and calendar feeds the app may use, each with its colour,
   * when linked here the home's calendar for it, and `keptFor` when its connector keeps it (only they link it, calendarTools.js); every
   * provider the app can't reach is named with why, one it may not use yet as such (D-258, amended 2026-12-06), never left out quietly,
   * and a linked calendar none listed is still listed (listUnlisted). `keeperOf(calendar)` adds who keeps a linked one (layerLocks.js).
   */
  async function available({ keeperOf = () => ({}) } = {}) {
    const linked = await everyRow(rec, "calendars", LINKED_CALENDARS);
    const here = new Map(linked.map((calendar) => [`${calendar.provider}\n${accountKeyOf(calendar.account)}\n${listedIdOf(calendar)}`, calendar]));
    const calendars = [];
    const problems = [];
    for (const provider of LINKED) {
      const answer = await ask({ provider, account: "" }, "calendar_info.calendars", {});
      if (!answer || answer.error) {
        problems.push(providerProblem(provider, answer));
        continue;
      }
      for (const { account, calendars: found = [], keptFor } of answer.accounts || []) {
        for (const entry of found) {
          calendars.push({
            ...(keptFor ? { keptFor: String(keptFor) } : {}),
            provider,
            account,
            id: entry.id,
            name: entry.name || entry.id,
            colour: entry.colour || "",
            primary: Boolean(entry.primary),
            writable: ["owner", "writer"].includes(entry.access),
            ...linkedState(here.get(`${provider}\n${accountKeyOf(account)}\n${entry.id}`), keeperOf)
          });
        }
      }
    }
    const shown = new Set(calendars.map((entry) => String(entry.linked)));
    listUnlisted(linked.filter((calendar) => !shown.has(String(calendar.id))), calendars, problems, "calendars", (calendar) => ({
      provider: calendar.provider,
      account: calendar.account,
      id: listedIdOf(calendar),
      // A feed linked by its link before is named by the id made from it: the link is the feed's secret.
      name: calendar.name || listedIdOf(calendar),
      colour: calendar.colour || "",
      primary: false,
      writable: false,
      ...linkedState(calendar, keeperOf)
    }));
    return { calendars, problems };
  }

  return Object.freeze({
    available,
    takeNotices,
    keepCurrent,
    catchUp,
    makeThere,
    newEventsCalendar,
    chooseNewEvents,
    sync,
    listen,
    stopListening,
    link,
    unlink,
    changeEvent,
    changeEvents,
    removeEvent
  });
}
