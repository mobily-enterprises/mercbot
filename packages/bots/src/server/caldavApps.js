import { randomUUID } from "node:crypto";
import ICAL from "ical.js";
import { calendarMultiGet, createObject, deleteObject, fetchCalendarObjects, fetchCalendars, syncCollection, updateObject } from "tsdav";
import { ConnectedAppError, localTime, zoned } from "./connectedApps.js";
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

const headersOf = (key, extra = {}) => ({ authorization: key.token, ...extra });

/** An address of the account's own server, or a refusal: never the password sent anywhere else. */
function own(key, address) {
  const home = new URL(String(key.api || ""));
  let url;
  try {
    url = new URL(String(address || ""), home);
  } catch {
    url = null;
  }
  if (!url || url.origin !== home.origin) {
    throw new ConnectedAppError("That isn't a calendar or an event of this CalDAV account: list its calendars, and use the ids they give.");
  }
  return url.href;
}

/** An occurrence's id: its object's address, and for one of a repeating event's, its original start. */
const seriesOf = (eventId) => String(eventId).split("#")[0];
const isOccurrence = (eventId) => String(eventId).includes("#");

/** An iCalendar time as the layer takes it: a day (YYYY-MM-DD) for an all-day one, else the moment in UTC. */
const whenOf = (time) => (time.isDate ? time.toString().slice(0, 10) : time.toJSDate().toISOString());

/** The events of one object (its iCalendar text): one event, or a repeating one's occurrences within `span`. */
function eventsOf(href, etag, data, span) {
  const calendar = new ICAL.Component(ICAL.parse(String(data)));
  for (const zone of calendar.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(zone);
  const parts = calendar.getAllSubcomponents("vevent");
  const masterPart = parts.find((part) => !part.hasProperty("recurrence-id")) || parts[0];
  if (!masterPart) return [];
  const master = new ICAL.Event(masterPart);
  for (const part of parts) if (part !== masterPart && part.hasProperty("recurrence-id")) master.relateException(part);
  const shaped = (id, event, start, end) => ({
    id,
    etag: String(etag || ""),
    cancelled: String(event.component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED",
    title: event.summary || "",
    start: whenOf(start),
    end: end ? whenOf(end) : "",
    location: event.location || "",
    description: event.description || "",
    series: href,
    span
  });
  if (!master.isRecurring()) return [shaped(href, master, master.startDate, master.endDate)];
  const from = Date.parse(span.from);
  const to = Date.parse(span.to);
  const found = [];
  const walk = master.iterator();
  for (let next = walk.next(), steps = 0; next && steps < 5000 && found.length < SERIES_MOST; next = walk.next(), steps += 1) {
    if (next.toJSDate().getTime() > to) break;
    const details = master.getOccurrenceDetails(next);
    if ((details.endDate || details.startDate).toJSDate().getTime() < from) continue;
    found.push(shaped(`${href}#${details.recurrenceId.toString()}`, details.item, details.startDate, details.endDate));
  }
  return found;
}

/** The span a read of occurrences covers, from now. */
const spanFrom = (now = Date.now()) => ({
  from: new Date(now - SPAN.backDays * DAY_MS).toISOString(),
  to: new Date(now + SPAN.aheadDays * DAY_MS).toISOString()
});

/** The text of a DAV property as tsdav parses it: a string, or `{ _text }`. */
const textOf = (value) => (typeof value === "string" ? value : value?._text ?? value?._cdata ?? "");

/** One object of the account's server: its text and version, or null when it's gone. */
async function objectOf(key, href) {
  const response = await key.fetch(own(key, href), { method: "GET", headers: headersOf(key) });
  if (response.status === 404) return null;
  if (!response.ok) throw new ConnectedAppError(`The CalDAV server answered ${response.status} reading that event.`);
  return { data: await response.text(), etag: response.headers.get("etag") || "" };
}

/** The account's calendars (that hold events), each by its address, with its name and colour. */
export async function listCalendars(key) {
  const home = own(key, key.api);
  const account = { accountType: "caldav", homeUrl: home, rootUrl: home };
  const calendars = await fetchCalendars({ account, headers: headersOf(key), fetch: key.fetch });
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
export async function calendarChanges(key, { calendarId, syncToken = "", pageToken = "", pageSize = PAGE }) {
  const url = own(key, calendarId);
  const size = Math.min(Math.max(Number(pageSize) || PAGE, 1), PAGE_MOST);
  const since = syncToken || undefined;
  const answers = await syncCollection({ url, props: { "d:getetag": {} }, syncLevel: 1, syncToken: since, headers: headersOf(key), fetch: key.fetch });
  // A refusal of the token answers for the collection itself; an object gone since it answers 404 for its own address.
  const refused = answers.length === 1 && answers[0].status >= 400 && (!answers[0].href || own(key, answers[0].href) === url);
  if (syncToken && refused) return { expired: true, events: [], nextPageToken: "", syncToken: "" };
  if (refused) throw new ConnectedAppError(`The CalDAV server answered ${answers[0].status} reading the calendar's changes.`);
  const cut = pageToken.lastIndexOf("|");
  const firstToken = pageToken ? pageToken.slice(0, cut) : textOf(answers[0]?.raw?.multistatus?.syncToken);
  const offset = pageToken ? Number(pageToken.slice(cut + 1)) : 0;
  const members = answers
    .filter((answer) => answer.href && own(key, answer.href) !== url)
    .map((answer) => ({ href: own(key, answer.href), gone: answer.status === 404, etag: textOf(answer.props?.getetag) }))
    .sort((a, b) => a.href.localeCompare(b.href));
  const page = members.slice(offset, offset + size);
  const span = spanFrom();
  const events = page.filter((member) => member.gone).map((member) => ({ id: member.href, cancelled: true, series: member.href, etag: "", span }));
  const wanted = page.filter((member) => !member.gone).map((member) => member.href);
  if (wanted.length) {
    const read = await calendarMultiGet({
      url,
      props: { "d:getetag": {}, "c:calendar-data": {} },
      objectUrls: wanted,
      depth: "1",
      headers: headersOf(key),
      fetch: key.fetch
    });
    for (const object of read) {
      const data = textOf(object.props?.calendarData);
      if (data) events.push(...eventsOf(own(key, object.href), textOf(object.props?.getetag), data, span));
    }
  }
  const more = offset + size < members.length;
  return { expired: false, events, nextPageToken: more ? `${firstToken}|${offset + size}` : "", syncToken: more ? "" : firstToken };
}

/** A calendar's events between two local times, as the bots' calendar tools read Google's, with its occurrences. */
async function eventsBetween(key, calendar, { from, to, timeZone }) {
  const span = { from: new Date(zoned(from, timeZone)).toISOString(), to: new Date(zoned(to, timeZone)).toISOString() };
  const objects = await fetchCalendarObjects({
    calendar: { url: calendar.id },
    timeRange: { start: span.from, end: span.to },
    headers: headersOf(key),
    fetch: key.fetch
  });
  return objects.flatMap((object) => eventsOf(own(key, object.url), object.etag, object.data, span))
    .filter((event) => !event.cancelled && overlaps(event, span));
}

/** Whether an event's time falls within a span, even in part. */
const overlaps = (event, span) =>
  Date.parse(event.end || event.start) >= Date.parse(span.from) && Date.parse(event.start) <= Date.parse(span.to);

/** An event as the bots' calendar tools show Google's: its times in the person's zone. */
const toEvent = (calendar, event, timeZone) => ({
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
  const lists = await Promise.all(calendars.map(async (calendar) => {
    const found = await eventsBetween(key, calendar, { from, to, timeZone }).catch(() => null);
    if (!found) return { events: [], more: false, unread: calendar.name };
    const matching = words ? found.filter((event) => `${event.title} ${event.description} ${event.location}`.toLowerCase().includes(words)) : found;
    const events = matching.slice(0, SHOWN).map((event) => toEvent(calendar, event, timeZone));
    return { events, more: matching.length > SHOWN, unread: null };
  }));
  const events = lists.flatMap((list) => list.events).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return { timeZone, events, ...(words ? { searched: true } : {}), ...calendarIncomplete(lists) };
}

/** One event, by its id (an occurrence's names its series). */
export async function getCalendarEvent(key, { calendarId, eventId, timeZone = "UTC" }) {
  const object = await objectOf(key, seriesOf(eventId));
  if (!object) throw new ConnectedAppError("That event isn't in the calendar any more.");
  const events = eventsOf(own(key, seriesOf(eventId)), object.etag, object.data, spanFrom());
  const event = events.find((entry) => entry.id === eventId) || events[0];
  return toEvent({ id: calendarId, name: "" }, event, timeZone);
}

/** A repeating event's occurrences between two local times. */
export async function eventOccurrences(key, { calendarId, eventId, from, to, timeZone }) {
  const object = await objectOf(key, seriesOf(eventId));
  if (!object) throw new ConnectedAppError("That event isn't in the calendar any more.");
  const span = { from: new Date(zoned(from, timeZone)).toISOString(), to: new Date(zoned(to, timeZone)).toISOString() };
  const events = eventsOf(own(key, seriesOf(eventId)), object.etag, object.data, span).filter((event) => overlaps(event, span));
  return { timeZone, events: events.map((event) => toEvent({ id: calendarId, name: "" }, event, timeZone)) };
}

/** An iCalendar moment in UTC, as a DTSTART or DTEND takes it. */
const icalMoment = (moment) => new Date(moment).toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
const escaped = (text) => String(text || "").replace(/\\/gu, "\\\\").replace(/;/gu, "\\;").replace(/,/gu, "\\,").replace(/\r?\n/gu, "\\n");

/** A new event in a calendar (the person's approval asked before, as for Google's), its id and version answered. */
export async function addCalendarEvent(key, { calendarId, title, start, end, timeZone, location = "", description = "", attendees = [] }) {
  if (attendees.length) {
    throw new ConnectedAppError("Invitations aren't sent from a CalDAV calendar here: add the event, then invite people from the calendar app.");
  }
  const calendar = own(key, calendarId || key.api);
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
  const response = await createObject({ url, data: text, headers: headersOf(key, { "content-type": "text/calendar; charset=utf-8" }), fetch: key.fetch });
  if (!response.ok) throw new ConnectedAppError(`The CalDAV server didn't add the event (it answered ${response.status}).`);
  return { id: url, etag: response.headers.get("etag") || "", title, start: new Date(starts).toISOString(), end: new Date(ends).toISOString() };
}

/** A change to a whole event, written back only if no one changed it there meanwhile (If-Match). */
export async function changeCalendarEvent(key, { eventId, title, start, end, timeZone, location, description }) {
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
  const response = await updateObject({ url: own(key, eventId), data: calendar.toString(), etag: object.etag, headers, fetch: key.fetch });
  if (response.status === 412) throw new ConnectedAppError("The event changed in the calendar meanwhile: read it again, then change it.");
  if (!response.ok) throw new ConnectedAppError(`The CalDAV server didn't take the change (it answered ${response.status}).`);
  return { id: own(key, eventId), etag: response.headers.get("etag") || "", title: event.summary, start: whenOf(event.startDate), end: event.endDate ? whenOf(event.endDate) : "" };
}

/** An event removed (the whole of a repeating one). */
export async function deleteCalendarEvent(key, { eventId }) {
  if (isOccurrence(eventId)) throw new ConnectedAppError("That's one date of a repeating event: remove it in the calendar app, where its repeats are.");
  const response = await deleteObject({ url: own(key, eventId), headers: headersOf(key), fetch: key.fetch });
  if (!response.ok && response.status !== 404) throw new ConnectedAppError(`The CalDAV server didn't remove the event (it answered ${response.status}).`);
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
