import { randomUUID } from "node:crypto";
import ICAL from "ical.js";
import { calendarMultiGet, createObject, deleteObject, fetchCalendarObjects, fetchCalendars, updateObject } from "tsdav";
import { ConnectedAppError, localTime, unlessBusy, zoned } from "./connectedApps.js";
import { davRefusal, davWork, headersOf, listingFetch, ownAddress, ownObject, syncPage, textOf, unlessBroken } from "./davCommon.js";
import { calendarIncomplete } from "./googleApps.js";

// A CalDAV calendar (iCloud, Fastmail, Nextcloud and any server speaking the standard, plan item 12), answering what the
// bots' calendar tools and the calendar layer ask of Google's and Outlook's (docs/providers.md). The key is the account's
// HTTP Basic credentials and its calendar home (davCredentials.js), and its fetch reaches public addresses only. Every
// address used is the home's origin: a calendar's id is its collection's address and an event's its object's, which an
// app's script passes back, so one pointing anywhere else is refused before the password is sent with it. A repeating
// event is one object there: it comes as its occurrences, 30 days back to a year ahead, at most 100, each naming its
// series and the span read (the layer cancels the ones no longer there, calendarSync.js `closeSeries`); one occurrence
// is changed only in the person's calendar app. CalDAV has no live notices, so `watch` answers none.

const DAY_MS = 86400000;
const SPAN = Object.freeze({ backDays: 30, aheadDays: 365 });
const SERIES_MOST = 100;
const PAGE = 25;
const PAGE_MOST = 50;
const SHOWN = 250;

/** An address of the account's own server, or a refusal (davCommon.js). */
const own = (key, address) => ownAddress(key, address, "a calendar or an event", "CalDAV");
/** One event's own file, never a whole calendar (davCommon.js `ownObject`). */
const ownEvent = (key, address) => ownObject(key, address, { what: "a calendar or an event", one: "event", whole: "calendar", service: "CalDAV" });

/** An occurrence's id: its object's address, and for one of a repeating event's, its original start. */
const seriesOf = (eventId) => String(eventId).split("#")[0];
const isOccurrence = (eventId) => String(eventId).includes("#");

/**
 * An iCalendar time's moment (ms). A floating time, one with no zone of its own ("9am", wherever the person is), is in
 * `timeZone`, the person's, when a read is for one; else, as for the layer, ical.js's reading (the server's clock).
 * @param {object} time an ICAL.Time
 * @param {string} [timeZone]
 */
const momentOf = (time, timeZone) =>
  (timeZone && !time.isDate && time.zone?.tzid === "floating" ? Date.parse(zoned(time.toString().slice(0, 19), timeZone)) : time.toJSDate().getTime());

/** An iCalendar time as the layer takes it: a day (YYYY-MM-DD) for an all-day one, else the moment in UTC. */
const whenOf = (time, timeZone) => (time.isDate ? time.toString().slice(0, 10) : new Date(momentOf(time, timeZone)).toISOString());

/**
 * The events of one object (its iCalendar text): one event, or a repeating one's occurrences within `span`; a floating
 * time in `timeZone`, the person's, when the read is for one.
 */
function eventsOf(href, etag, data, span, budget = ruleBudget(), timeZone = "") {
  return withZones(data, (parts) => eventsOfParts(href, etag, parts, span, budget, timeZone));
}

/**
 * How much working out of repeating dates one series, and one read of a calendar or feed, may do: each check of a date
 * against its rule's parts, and each year a yearly rule looks through, is a step (2026-12-06, security pass). A person
 * chooses the calendar or feed, and so its rules: ical.js looks for a rule's next date with no end, so one that can never
 * come (every day of February the 30th) would hold the server for good, and thousands of rules started long ago would
 * hold it for minutes. A series past its steps, or any once the read's are spent, is cut where it got to (the read then
 * `cut`): the layer cancels nothing past that, and the bots' read says it ends early.
 */
const SERIES_STEPS = 10000;
const READ_STEPS = 50000;
/** A series' or a read's steps spent (thrown from within ical.js, caught by eventsOfParts). */
class StepsSpent extends Error {}
/** The read working out dates just now: it runs at once and awaits nothing (withZones), so no other read is counted in it. */
let stepping = null;
for (const name of ["check_contracting_rules", "expand_year_days"]) {
  const original = ICAL.RecurIterator.prototype[name];
  ICAL.RecurIterator.prototype[name] = function counted(...args) {
    if (stepping) {
      stepping.read -= 1;
      stepping.series -= 1;
      if (stepping.read < 0 || stepping.series < 0) throw new StepsSpent();
    }
    return original.apply(this, args);
  };
}
/**
 * One read's steps (READ_STEPS), shared by every series it works out; `cut` once a series was cut short of the span, and
 * `coveredTo`, the earliest time a series stopped at (a cap of dates or of steps), "" while none did.
 */
export const ruleBudget = () => ({ read: READ_STEPS, series: 0, cut: false, coveredTo: "" });

/**
 * An iCalendar text's events (VEVENTs), read by `read` with the text's own time zones known only meanwhile: ical.js
 * keeps zones for the whole process, so one person's calendar must never change how anyone else's events are read (UTC
 * among them). `read` runs at once and awaits nothing, so no other read sees them; the zones it replaced come back.
 * @template T
 * @param {string} data
 * @param {(parts: object[]) => T} read
 */
export function withZones(data, read) {
  const calendar = new ICAL.Component(ICAL.parse(String(data)));
  const zones = calendar.getAllSubcomponents("vtimezone").filter((zone) => zone.getFirstPropertyValue("tzid"));
  const before = zones.map((zone) => {
    const name = String(zone.getFirstPropertyValue("tzid"));
    // get(), not has(): ical.js fills in the zones it knows (UTC, Z and GMT) on first use, so until then has("UTC") is
    // false, and a calendar naming a zone UTC would leave UTC unknown after its read: a later UTC time read as floating,
    // in the server's own zone.
    return [name, ICAL.TimezoneService.get(name) || null];
  });
  for (const zone of zones) ICAL.TimezoneService.register(zone);
  try {
    return read(calendar.getAllSubcomponents("vevent"));
  } finally {
    for (const [name, kept] of before.reverse()) {
      if (kept) ICAL.TimezoneService.register(kept, name);
      else ICAL.TimezoneService.remove(name);
    }
  }
}

/**
 * One event's parts (its master and the exceptions of its repeats, sharing a UID) as events: itself, or its occurrences
 * within `span`, each id'd by `href` and naming it as their series (an ICS feed's provider reads a feed's this way). A
 * floating time is in `timeZone`, the person's, when the read is for one (momentOf).
 */
export function eventsOfParts(href, etag, parts, span, budget = ruleBudget(), timeZone = "") {
  const masterPart = parts.find((part) => !part.hasProperty("recurrence-id")) || parts[0];
  if (!masterPart) return [];
  const master = new ICAL.Event(masterPart);
  // An event with no start isn't one to show or keep (the layer places each by its start): it's left out.
  if (!master.startDate) return [];
  for (const part of parts) if (part !== masterPart && part.hasProperty("recurrence-id")) master.relateException(part);
  const shaped = (id, event, start, end) => ({
    id,
    etag: String(etag || ""),
    cancelled: String(event.component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED",
    title: event.summary || "",
    start: whenOf(start, timeZone),
    end: end ? whenOf(end, timeZone) : "",
    location: event.location || "",
    description: event.description || "",
    series: href,
    span
  });
  if (!master.isRecurring()) return [shaped(href, master, master.startDate, master.endDate)];
  const from = Date.parse(span.from);
  const to = Date.parse(span.to);
  const found = [];
  // A date ending before the span is passed over without working out its details, unless one of the event's dates was
  // moved (an exception), which could bring it into the span.
  const moved = Object.keys(master.exceptions || {}).length > 0 || (master.rangeExceptions || []).length > 0;
  const length = master.endDate ? momentOf(master.endDate, timeZone) - momentOf(master.startDate, timeZone) : 0;
  // Whether the walk got past the span, or to the rule's end: otherwise a limit stopped it.
  let whole = false;
  budget.series = SERIES_STEPS;
  stepping = budget;
  try {
    const walk = master.iterator(steppedFrom(master, from));
    let next = walk.next();
    for (let steps = 0; next && steps < 5000 && found.length < SERIES_MOST; next = walk.next(), steps += 1) {
      const at = momentOf(next, timeZone);
      if (at > to) break;
      if (!moved && at + length < from) continue;
      const details = master.getOccurrenceDetails(next);
      if (momentOf(details.endDate || details.startDate, timeZone) < from) continue;
      found.push(shaped(`${href}#${details.recurrenceId.toString()}`, details.item, details.startDate, details.endDate));
    }
    whole = !next || momentOf(next, timeZone) > to;
  } catch (error) {
    if (!(error instanceof StepsSpent)) throw error;
  } finally {
    stepping = null;
  }
  if (whole) return found;
  if (found.length < SERIES_MOST) budget.cut = true;
  // Where the read is known to: the earliest a series of it got to (a feed is one series to the layer, icsApps.js).
  const reached = found.length ? found.at(-1).start : span.from;
  if (!budget.coveredTo || Date.parse(reached) < Date.parse(budget.coveredTo)) budget.coveredTo = reached;
  return found.length ? coveredTo(found, reached) : [];
}

/** How long one step of a repeating rule is, for the rules whose step is always the same: a day, an hour, a minute. */
const STEP_SECONDS = Object.freeze({ DAILY: 86400, HOURLY: 3600, MINUTELY: 60, SECONDLY: 1 });

/**
 * Where a repeating event's dates are stepped from for a span starting at `from` (ms): its own start moved on by whole
 * steps of its rule to just before the span, so a daily one begun twenty years ago reaches today in a few steps, on the
 * days its rule gives (2026-12-05). Its own start (undefined) for a rule counted from it (COUNT), several rules or added
 * dates, a rule whose steps differ in length (weekly and longer, which reach any span within the step limit), or a span
 * near its start. A start moved there may not be a date of its own: it falls before the span, which leaves it out.
 * @param {object} master the event (ICAL.Event)
 * @param {number} from
 */
function steppedFrom(master, from) {
  const rules = master.component.getAllProperties("rrule");
  if (rules.length !== 1 || master.component.hasProperty("rdate")) return undefined;
  const rule = rules[0].getFirstValue();
  const seconds = STEP_SECONDS[rule.freq];
  if (!seconds || rule.count) return undefined;
  const interval = Math.max(1, Number(rule.interval) || 1);
  const start = master.startDate;
  const length = master.endDate ? master.endDate.toJSDate().getTime() - start.toJSDate().getTime() : 0;
  // A step short of the span, and its length before it, so no date overlapping the span is stepped past.
  const steps = Math.floor((from - length - start.toJSDate().getTime()) / (seconds * 1000 * interval)) - 1;
  if (steps <= 0) return undefined;
  const moved = start.clone();
  // A day is stepped as a day in the event's own zone, whatever its clocks did meanwhile.
  if (rule.freq === "DAILY") moved.adjust(steps * interval, 0, 0, 0);
  else moved.adjust(0, 0, 0, steps * interval * seconds);
  return moved;
}

/**
 * Events cut at a read's cap, each saying the span it really covers: up to `to`. The layer cancels only what's gone
 * within the span an event came with (calendarSync.js `closeSeries`), so an occurrence the cap left out never looks gone.
 * @param {Array<{ span: { from: string, to: string } }>} events
 * @param {string} to an ISO time or a day
 */
export function coveredTo(events, to) {
  const span = { from: events[0]?.span?.from, to: new Date(Date.parse(to)).toISOString() };
  return events.map((event) => ({ ...event, span }));
}

/**
 * The week a read's repeating dates were worked out in, kept in its place (`w<week>~<the server's token>`): a place
 * from an earlier week is read as expired, so the calendar comes again whole and each repeating event's dates move on
 * with the window (a month back to a year ahead), never running out once it has passed. Answers the token to ask the
 * server from, or null when it must be read whole again.
 */
export const weekOf = (now = Date.now()) => Math.floor(now / (7 * DAY_MS));
export function placeFrom(token, now = Date.now()) {
  const [, week, kept] = /^w(\d+)~(.*)$/su.exec(String(token || "")) || [];
  return week !== undefined && Number(week) === weekOf(now) ? kept : null;
}
export const placeOf = (token, now = Date.now()) => (token ? `w${weekOf(now)}~${token}` : "");

/** The span a read of occurrences covers, from now. */
export const spanFrom = (now = Date.now()) => ({
  from: new Date(now - SPAN.backDays * DAY_MS).toISOString(),
  to: new Date(now + SPAN.aheadDays * DAY_MS).toISOString()
});

/** One object of the account's server: its text and version, or null when it's gone. */
async function objectOf(key, href) {
  return davWork(key, "CalDAV", async () => {
    const response = await key.fetch(ownEvent(key, href), { method: "GET", headers: headersOf(key) });
    if (response.status === 404) return null;
    if (!response.ok) throw davRefusal(response.status, "CalDAV");
    return { data: await response.text(), etag: response.headers.get("etag") || "" };
  });
}

/** The account's calendars (that hold events), each by its address, with its name and colour. */
export async function listCalendars(key) {
  const home = own(key, key.api);
  const account = { accountType: "caldav", homeUrl: home, rootUrl: home };
  const calendars = await davWork(key, "CalDAV", () => fetchCalendars({ account, headers: headersOf(key), fetch: listingFetch(key, "CalDAV") }));
  return calendars
    .filter((calendar) => !calendar.components?.length || calendar.components.includes("VEVENT"))
    .map((calendar) => ({
      id: own(key, calendar.url),
      name: String(textOf(calendar.displayName) || calendar.url),
      access: "owner",
      ...(calendar.calendarColor ? { colour: String(calendar.calendarColor).slice(0, 7) } : {}),
      ...(calendar.timezone ? { timeZone: String(calendar.timezone).match(/TZID:([^\r\n]+)/u)?.[1] } : {})
    }));
}

/**
 * One page of what changed in a calendar, as Google's `calendarChanges` answers (D-215): WebDAV sync (RFC 6578) from
 * `syncToken`, or every object without one, a page of `pageSize` objects read in full a time. The list of changes is
 * read again from the same token on each page, and the token kept at the end is the first page's, so nothing changed
 * meanwhile is lost (an object changed twice just comes twice). A token the server forgot is `expired`.
 */
export async function calendarChanges(key, { calendarId, syncToken = "", pageToken = "", pageSize = PAGE, timeZone = "" }) {
  const url = own(key, calendarId);
  const size = Math.min(Math.max(Number(pageSize) || PAGE, 1), PAGE_MOST);
  const since = syncToken ? placeFrom(syncToken) : "";
  if (since === null) return { expired: true, events: [], nextPageToken: "", syncToken: "" };
  const page = await davWork(key, "CalDAV", () => syncPage(key, url, { syncToken: since, pageToken, size, own: (address) => own(key, address), service: "CalDAV" }));
  if (page.expired) return { expired: true, events: [], nextPageToken: "", syncToken: "" };
  const span = spanFrom();
  const budget = ruleBudget();
  const events = page.members.filter((member) => member.gone).map((member) => ({ id: member.href, cancelled: true, series: member.href, etag: "", span }));
  const wanted = page.members.filter((member) => !member.gone).map((member) => member.href);
  if (wanted.length) {
    const read = await davWork(key, "CalDAV", () => calendarMultiGet({
      url,
      props: { "d:getetag": {}, "c:calendar-data": {} },
      objectUrls: wanted,
      depth: "1",
      headers: headersOf(key),
      fetch: listingFetch(key, "CalDAV")
    }));
    for (const object of read) {
      const data = textOf(object.props?.calendarData);
      const href = own(key, object.href);
      // A floating time in `timeZone` when the caller names one (the home's, 2026-12-06).
      if (data) events.push(...unlessBroken(() => eventsOf(href, textOf(object.props?.getetag), data, span, budget, timeZone), []));
    }
  }
  return { expired: false, events, nextPageToken: page.nextPageToken, syncToken: placeOf(page.syncToken) };
}

/** The span between two local times in a zone, as ISO moments. */
const spanOf = ({ from, to, timeZone }) => ({
  from: new Date(zoned(from, timeZone)).toISOString(),
  to: new Date(zoned(to, timeZone)).toISOString()
});

/**
 * Whether a read's events were cut at a cap (a series' most occurrences, a feed's most events: `coveredTo`) before the
 * end of `span`: what comes after where it stopped wasn't read, so no time there may be called free.
 */
export const cutShort = (events, span) => events.some((event) => event.span && Date.parse(event.span.to) < Date.parse(span.to));

/** A calendar's events within a span, as the bots' calendar tools read Google's, with its occurrences, in `timeZone`. */
async function eventsBetween(key, calendar, span, budget, timeZone) {
  const objects = await davWork(key, "CalDAV", () => fetchCalendarObjects({
    calendar: { url: calendar.id },
    timeRange: { start: span.from, end: span.to },
    headers: headersOf(key),
    fetch: listingFetch(key, "CalDAV")
  }));
  return objects.flatMap((object) => {
    const href = own(key, object.url);
    return unlessBroken(() => eventsOf(href, object.etag, object.data, span, budget, timeZone), []);
  })
    .filter((event) => !event.cancelled && overlaps(event, span, timeZone));
}

/** The day after a day (YYYY-MM-DD). */
const dayAfter = (day) => new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10);

/**
 * Whether an event's time falls within a span, even in part. With `timeZone`, the person's (the bots' reads), an all-day
 * event is its days there, from midnight to midnight, the end day not among them (as Google's are), so a day read in
 * Perth or New York takes that day's all-day events, never the day before's or after's; without one (the layer's reads)
 * its days are UTC's, and a timed event's moments are the same either way.
 * @param {{ start: string, end?: string }} event
 * @param {{ from: string, to: string }} span
 * @param {string} [timeZone]
 */
export function overlaps(event, span, timeZone = "") {
  if (!timeZone || event.start.length !== 10) {
    return Date.parse(event.end || event.start) >= Date.parse(span.from) && Date.parse(event.start) <= Date.parse(span.to);
  }
  const end = event.end || dayAfter(event.start);
  return Date.parse(zoned(end, timeZone)) > Date.parse(span.from) && Date.parse(zoned(event.start, timeZone)) < Date.parse(span.to);
}

/** An event as the bots' calendar tools show Google's: its times in the person's zone. */
export const toEvent = (calendar, event, timeZone) => ({
  id: event.id,
  calendarId: calendar.id,
  calendar: calendar.name,
  title: event.title || "(no title)",
  start: event.start.length === 10 ? event.start : localTime(event.start, timeZone),
  end: !event.end || event.end.length === 10 ? event.end : localTime(event.end, timeZone),
  location: event.location || undefined,
  ...(event.start.length === 10 ? { allDay: true } : {}),
  ...(isOccurrence(event.id) ? { repeats: seriesOf(event.id) } : {})
});

/** Every calendar's events between two local times, in time order; a calendar that can't be read is named. */
export async function calendarEvents(key, { from, to, timeZone, q = "" }) {
  const calendars = await listCalendars(key);
  const words = String(q || "").toLowerCase();
  const span = spanOf({ from, to, timeZone });
  const lists = await Promise.all(calendars.map(async (calendar) => {
    const budget = ruleBudget();
    // A calendar that can't be read is named; a busy server is the whole answer, saying when to try again.
    const found = await eventsBetween(key, calendar, span, budget, timeZone).catch(unlessBusy(null));
    if (!found) return { events: [], more: false, unread: calendar.name };
    const matching = words ? found.filter((event) => `${event.title} ${event.description} ${event.location}`.toLowerCase().includes(words)) : found;
    const events = matching.slice(0, SHOWN).map((event) => toEvent(calendar, event, timeZone));
    return { events, more: matching.length > SHOWN || cutShort(found, span) || budget.cut, unread: null };
  }));
  const events = lists.flatMap((list) => list.events).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return { timeZone, events, ...(words ? { searched: true } : {}), ...calendarIncomplete(lists) };
}

/** What the bots are told of an event the server keeps that can't be read (its start missing or written wrongly). */
const unreadable = () => new ConnectedAppError("That event is written in a way Mercbot can't read (its start is missing or wrong): see it in the calendar app.");

/** One event, by its id (an occurrence's names its series). */
export async function getCalendarEvent(key, { calendarId, eventId, timeZone = "UTC" }) {
  const object = await objectOf(key, seriesOf(eventId));
  if (!object) throw new ConnectedAppError("That event isn't in the calendar any more.");
  const href = own(key, seriesOf(eventId));
  const events = unlessBroken(() => eventsOf(href, object.etag, object.data, spanFrom(), ruleBudget(), timeZone), null);
  if (!events) throw unreadable();
  const event = isOccurrence(eventId) ? events.find((entry) => entry.id === eventId) : events[0];
  if (!event && isOccurrence(eventId)) throw new ConnectedAppError("That isn't one of its dates between a month ago and a year ahead: list the event's dates, and use the ids they give.");
  if (!event) throw new ConnectedAppError("That repeating event has no dates between a month ago and a year ahead: see it in the calendar app.");
  return toEvent({ id: calendarId, name: "" }, event, timeZone);
}

/** A repeating event's occurrences between two local times. */
export async function eventOccurrences(key, { calendarId, eventId, from, to, timeZone }) {
  const object = await objectOf(key, seriesOf(eventId));
  if (!object) throw new ConnectedAppError("That event isn't in the calendar any more.");
  const span = spanOf({ from, to, timeZone });
  const budget = ruleBudget();
  const read = unlessBroken(() => eventsOf(own(key, seriesOf(eventId)), object.etag, object.data, span, budget, timeZone), null);
  if (!read) throw unreadable();
  const events = read.filter((event) => overlaps(event, span, timeZone));
  const cut = budget.cut || cutShort(events, span) ? { incomplete: true } : {};
  return { timeZone, events: events.map((event) => toEvent({ id: calendarId, name: "" }, event, timeZone)), ...cut };
}

/** An iCalendar moment in UTC, as a DTSTART or DTEND takes it. */
const icalMoment = (moment) => new Date(moment).toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
const escaped = (text) => String(text || "").replace(/\\/gu, "\\\\").replace(/;/gu, "\\;").replace(/,/gu, "\\,").replace(/\r\n|\r|\n/gu, "\\n");

/** A new event in a calendar (the person's approval asked before, as for Google's), its id and version answered. */
export async function addCalendarEvent(key, { calendarId, title, start, end, timeZone, location = "", description = "", attendees = [] }) {
  if (attendees.length) {
    throw new ConnectedAppError("Invitations aren't sent from a CalDAV calendar here: add the event, then invite people from the calendar app.");
  }
  // No calendar named ("my calendar"): the account's first, as Google's main one is; the home itself holds no events.
  const first = calendarId ? "" : (await listCalendars(key))[0]?.id;
  if (!calendarId && !first) throw new ConnectedAppError("This CalDAV account has no calendar to add the event to: make one in the calendar app.");
  const calendar = own(key, calendarId || first);
  const uid = randomUUID();
  const starts = timeZone ? zoned(start, timeZone) : start;
  const ends = end ? (timeZone ? zoned(end, timeZone) : end) : new Date(Date.parse(starts) + 3600000).toISOString();
  const text = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mercbot//EN", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${icalMoment(Date.now())}`,
    `DTSTART:${icalMoment(starts)}`, `DTEND:${icalMoment(ends)}`, `SUMMARY:${escaped(title)}`,
    ...(location ? [`LOCATION:${escaped(location)}`] : []), ...(description ? [`DESCRIPTION:${escaped(description)}`] : []),
    "END:VEVENT", "END:VCALENDAR", ""
  ].join("\r\n");
  const url = own(key, `${calendar.replace(/\/?$/u, "/")}${uid}.ics`);
  const response = await davWork(key, "CalDAV", () => createObject({ url, data: text, headers: headersOf(key, { "content-type": "text/calendar; charset=utf-8" }), fetch: key.fetch }), { change: true });
  if (!response.ok) throw davRefusal(response.status, "CalDAV", { change: true });
  return { id: url, etag: response.headers.get("etag") || "", title, start: new Date(starts).toISOString(), end: new Date(ends).toISOString() };
}

/** A change to a whole event, written back only if no one changed it there meanwhile (If-Match). */
export async function changeCalendarEvent(key, { eventId, title, start, end, timeZone, location, description, attendees = [] }) {
  if (attendees.length) {
    throw new ConnectedAppError("Invitations aren't sent from a CalDAV calendar here: change the event, then invite people from the calendar app.");
  }
  if (isOccurrence(eventId)) throw new ConnectedAppError("That's one date of a repeating event: change it in the calendar app, where its repeats are.");
  const object = await objectOf(key, eventId);
  if (!object) throw new ConnectedAppError("That event isn't in the calendar any more.");
  const calendar = new ICAL.Component(ICAL.parse(object.data));
  const part = calendar.getAllSubcomponents("vevent").find((entry) => !entry.hasProperty("recurrence-id"));
  const event = new ICAL.Event(part);
  if (title !== undefined) event.summary = String(title);
  if (description !== undefined) event.description = String(description);
  if (location !== undefined) event.location = String(location);
  if (start) event.startDate = ICAL.Time.fromJSDate(new Date(timeZone ? zoned(start, timeZone) : start), true);
  if (end) event.endDate = ICAL.Time.fromJSDate(new Date(timeZone ? zoned(end, timeZone) : end), true);
  const headers = headersOf(key, { "content-type": "text/calendar; charset=utf-8" });
  const url = ownEvent(key, eventId);
  const response = await davWork(key, "CalDAV", () => updateObject({ url, data: calendar.toString(), etag: object.etag, headers, fetch: key.fetch }), { change: true });
  if (response.status === 412) throw new ConnectedAppError("The event changed in the calendar meanwhile: read it again, then change it.");
  if (!response.ok) throw davRefusal(response.status, "CalDAV", { change: true });
  return { id: url, etag: response.headers.get("etag") || "", title: event.summary, start: whenOf(event.startDate), end: event.endDate ? whenOf(event.endDate) : "" };
}

/** An event removed (the whole of a repeating one). */
export async function deleteCalendarEvent(key, { eventId }) {
  if (isOccurrence(eventId)) throw new ConnectedAppError("That's one date of a repeating event: remove it in the calendar app, where its repeats are.");
  const response = await davWork(key, "CalDAV", () => deleteObject({ url: ownEvent(key, eventId), headers: headersOf(key), fetch: key.fetch }), { change: true });
  if (!response.ok && response.status !== 404) throw davRefusal(response.status, "CalDAV", { change: true });
  return { removed: true };
}

export async function answerInvitation() {
  throw new ConnectedAppError("Invitations in a CalDAV calendar are answered in the calendar app.");
}

/** CalDAV sends no notices: the calendar comes in every 15 minutes, which the layer keeps as no problem. */
export async function watchCalendar() {
  return { none: true };
}

export async function stopWatching() {
  return { stopped: true };
}
