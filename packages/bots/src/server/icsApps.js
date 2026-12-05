import { createHash } from "node:crypto";
import { feedIdOf } from "@local/apps/server/calendarSync";
import { coveredTo, cutShort, eventsOfParts, overlaps, placeFrom, placeOf, ruleBudget, spanFrom, toEvent, withZones } from "./caldavApps.js";
import { ConnectedAppError, zoned } from "./connectedApps.js";

// A calendar feed (ICS, plan item 12), read-only: the bots' calendar tools read it, and the calendar layer keeps its
// events, as a Google calendar's, from the feed read whole each time (it has no changes to ask for). The feed is one
// series to the layer (calendarSync.js `closeSeries`): every event of it comes each time it changed, at most 200 within
// the span, so one gone from it is cancelled here; nothing is read in when the feed hasn't changed that week (its hash,
// marked with the week, is the sync token: a new week reads it again, so its repeating dates move on). An event's id
// is the feed's link and its UID (an occurrence's adds its original start), its version a hash of what it says. Nothing
// is ever written to a feed: it changes where it's published.

const FEED_MOST = 200;
const READ_ONLY = "A calendar feed is read-only here: it changes where it's published.";

const hashOf = (text) => createHash("sha256").update(String(text)).digest("base64url").slice(0, 22);

/**
 * What a feed's calendar and events are named by for a calendar id it was given: its id made from the link, or, for a
 * feed linked by its link before, the link itself (its events keep their ids, so nothing comes in twice); any other id is
 * refused, as a feed account reads only its own link.
 */
function baseOf(key, calendarId) {
  const given = String(calendarId || feedIdOf(key.api));
  if (given === String(key.api) || given === feedIdOf(key.api)) return given;
  throw new ConnectedAppError("That isn't this calendar feed: list its calendars, and use the id they give.");
}
/**
 * A feed's event as the bots' calendar tools show it (caldavApps.js `toEvent`): its id is `<feed>#<uid>`, an occurrence's
 * `<feed>#<uid>#<start>`, so `repeats`, the id its dates are read by, is its series' `<feed>#<uid>`, and only an
 * occurrence has one: never the whole feed's id, whose dates would be every event in it.
 */
function shownEvent(calendar, event, timeZone) {
  const { repeats: _first, ...shown } = toEvent(calendar, event, timeZone);
  const parts = String(event.id).split("#");
  return parts.length > 2 ? { ...shown, repeats: parts.slice(0, 2).join("#") } : shown;
}

/** An event id's feed base: the link for a feed linked by its link before, else the id made from it. */
const baseOfEvent = (key, eventId) => (String(eventId).startsWith(`${key.api}#`) ? key.api : feedIdOf(key.api));

/** The redirects a feed's link may answer with, and how many are followed. */
const REDIRECTS = Object.freeze([301, 302, 303, 307, 308]);
const REDIRECTS_MOST = 3;

/**
 * The feed's answer from its link: a redirect followed up to REDIRECTS_MOST times (a published feed often answers from
 * another address), each to an https address and asked through the account's own fetch, which reaches public addresses
 * only (2026-12-05).
 */
async function feedAnswer(key) {
  let address = key.api;
  for (let hop = 0; ; hop += 1) {
    const response = await key.fetch(address, { headers: { accept: "text/calendar, */*" } });
    const location = REDIRECTS.includes(response.status) ? response.headers.get("location") : null;
    if (!location) return response;
    await response.body?.cancel().catch(() => {});
    if (hop >= REDIRECTS_MOST) throw new ConnectedAppError("The calendar feed's link sends Mercbot on more than 3 times: check the link where it's published.");
    let next = null;
    try {
      next = new URL(location, address);
    } catch {
      next = null;
    }
    if (next?.protocol !== "https:" || next.username || next.password) {
      throw new ConnectedAppError("The calendar feed's link sends Mercbot to an address that isn't https, so it isn't followed: check the link where it's published.");
    }
    address = next.href;
  }
}

/** The feed's text and its name. */
async function feedOf(key) {
  const response = await feedAnswer(key);
  if (!response.ok) throw new ConnectedAppError(`The calendar feed didn't answer (it gave ${response.status}): its link may have changed.`);
  const text = await response.text();
  if (!/BEGIN:VCALENDAR/u.test(text)) throw new ConnectedAppError("The calendar feed's link no longer gives a calendar.");
  const name = /^X-WR-CALNAME:(.+)$/mu.exec(text)?.[1]?.trim() || new URL(key.api).host;
  return { text, name };
}

/** A feed's events' parts, by UID (an event's master and the exceptions of its repeats share one). */
function byUidOf(parts) {
  const byUid = new Map();
  for (const part of parts) {
    const uid = String(part.getFirstPropertyValue("uid") || hashOf(part.toString()));
    byUid.set(uid, [...(byUid.get(uid) || []), part]);
  }
  return byUid;
}

/**
 * Every event of the feed within `span`, each an event of its UID, all of the feed's series; at most FEED_MOST, the
 * span then ending before the first one left out. Its repeating dates share one read's steps (`budget`, caldavApps.js).
 */
function feedEvents(base, text, span, budget = ruleBudget()) {
  return withZones(text, (parts) => eventsWithin(base, byUidOf(parts), span, budget));
}

/**
 * The events of a feed's parts by UID within `span` (feedEvents, above, with the feed's zones known), named by `base`.
 * The feed is one series to the layer, so every event says one span: up to where the read is known whole, before the
 * first event left out past FEED_MOST and no later than where any of its series stopped (a cap of dates or of steps).
 */
function eventsWithin(base, byUid, span, budget) {
  const events = [];
  for (const [uid, parts] of byUid) {
    const version = hashOf(parts.map((part) => part.toString()).join("\n"));
    events.push(...eventsOfParts(`${base}#${encodeURIComponent(uid)}`, version, parts, span, budget).map((event) => ({ ...event, series: base })));
  }
  const inSpan = events.filter((event) => overlaps(event, span)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const kept = inSpan.slice(0, FEED_MOST);
  // Cut at the cap: the span ends just before the first event left out, so the layer never cancels it as gone.
  const ends = [span.to, ...(inSpan.length > FEED_MOST ? [new Date(Date.parse(inSpan[FEED_MOST].start) - 1).toISOString()] : []),
    ...(budget.coveredTo ? [budget.coveredTo] : [])].map((time) => Date.parse(time));
  const to = Math.min(...ends);
  return to < Date.parse(span.to) ? coveredTo(kept, new Date(to).toISOString()) : kept;
}

/** The feed as one calendar, which can only be read. */
export async function listCalendars(key) {
  const { name } = await feedOf(key);
  return [{ id: feedIdOf(key.api), name, access: "reader" }];
}

/**
 * The feed's events, as a calendar's changes are answered (D-215): all of them within the span whenever the feed
 * changed (one page), none when it hasn't; a feed left with none in the span comes as its series removed.
 */
export async function calendarChanges(key, { calendarId, syncToken = "" }) {
  const base = baseOf(key, calendarId);
  const { text } = await feedOf(key);
  // The feed's hash, marked with the week its repeating dates were worked out in: unchanged this week, nothing comes.
  const hash = hashOf(text);
  const token = placeOf(hash);
  if (placeFrom(syncToken) === hash) return { expired: false, events: [], nextPageToken: "", syncToken: token };
  const span = spanFrom();
  const budget = ruleBudget();
  const events = feedEvents(base, text, span, budget);
  // A feed left with no events is its series removed; one whose read was cut short isn't known to have none.
  const gone = !events.length && !budget.coveredTo;
  return { expired: false, events: gone ? [{ id: base, cancelled: true, series: base, etag: "", span }] : events, nextPageToken: "", syncToken: token };
}

/** The feed's events between two local times, as the bots' calendar tools read Google's. */
export async function calendarEvents(key, { from, to, timeZone, q = "" }) {
  const { text, name } = await feedOf(key);
  const span = { from: new Date(zoned(from, timeZone)).toISOString(), to: new Date(zoned(to, timeZone)).toISOString() };
  const words = String(q || "").toLowerCase();
  const calendar = { id: feedIdOf(key.api), name };
  const budget = ruleBudget();
  const read = feedEvents(calendar.id, text, span, budget);
  const found = read.filter((event) => !event.cancelled && (!words || `${event.title} ${event.description} ${event.location}`.toLowerCase().includes(words)));
  // A feed, or a series in it, cut at its most before the end of the span: the days after weren't read.
  const incomplete = cutShort(read, span) || budget.cut ? { incomplete: true } : {};
  const events = found.map((event) => shownEvent(calendar, event, timeZone));
  return { timeZone, events, ...(words ? { searched: true } : {}), ...incomplete };
}

/** One of the feed's events, by its id. */
export async function getCalendarEvent(key, { eventId, timeZone = "UTC" }) {
  const { text, name } = await feedOf(key);
  const base = baseOfEvent(key, eventId);
  const event = feedEvents(base, text, spanFrom()).find((entry) => entry.id === eventId || entry.id.startsWith(`${eventId}#`));
  if (!event) throw new ConnectedAppError("That event isn't in the calendar feed any more.");
  return shownEvent({ id: base, name }, event, timeZone);
}

/** A repeating event's occurrences between two local times. */
export async function eventOccurrences(key, { eventId, from, to, timeZone }) {
  const { text, name } = await feedOf(key);
  const series = String(eventId).split("#").slice(0, 2).join("#");
  const span = { from: new Date(zoned(from, timeZone)).toISOString(), to: new Date(zoned(to, timeZone)).toISOString() };
  const base = baseOfEvent(key, eventId);
  const budget = ruleBudget();
  const events = feedEvents(base, text, span, budget).filter((event) => event.id === series || event.id.startsWith(`${series}#`));
  const cut = budget.cut || cutShort(events, span) ? { incomplete: true } : {};
  return { timeZone, events: events.map((event) => shownEvent({ id: base, name }, event, timeZone)), ...cut };
}

export async function addCalendarEvent() {
  throw new ConnectedAppError(READ_ONLY);
}

export async function changeCalendarEvent() {
  throw new ConnectedAppError(READ_ONLY);
}

export async function deleteCalendarEvent() {
  throw new ConnectedAppError(READ_ONLY);
}

export async function answerInvitation() {
  throw new ConnectedAppError(READ_ONLY);
}

/** A feed sends no notices: it's read every 15 minutes. */
export async function watchCalendar() {
  return { none: true };
}

export async function stopWatching() {
  return { stopped: true };
}
