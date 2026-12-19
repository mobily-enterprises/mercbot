import { ConnectedAppError, batchDone, cappedBody, hasDotSegment, localTime, troubleAt, unanswered, unlessBusy, zoned } from "./connectedApps.js";
import { calendarIncomplete } from "./googleApps.js";
import { GRAPH_ORIGIN, allDone, call, graphBatch, graphUrl } from "./graphApi.js";

// Bots using the person's connected Microsoft account (D-31): Outlook mail, calendar and contacts,
// and OneDrive, through Microsoft Graph. The same calls as googleApps.js, so tools treat both alike. Every request goes
// through the account's own fetch (`key`, an AppKey), in its Request pace (D-96), by graphApi.js.

/** A moment as Graph wants it: UTC, without an offset, with timeZone "UTC" beside it. */
const utc = (local, timeZone) => new Date(zoned(local, timeZone)).toISOString().replace("Z", "");

/** One event as the tools see it, its times in the person's time zone. */
const toEvent = (calendar, event, timeZone) => ({
  id: event.id,
  calendar: calendar?.name,
  title: event.subject || "(no title)",
  // An all-day event is its dates (midnight to midnight, no moment in any zone), as Google's is: never moved a day.
  start: event.isAllDay ? event.start?.dateTime?.slice(0, 10) : localTime(`${event.start?.dateTime?.slice(0, 19)}Z`, timeZone),
  end: event.isAllDay ? event.end?.dateTime?.slice(0, 10) : localTime(`${event.end?.dateTime?.slice(0, 19)}Z`, timeZone),
  location: event.location?.displayName || undefined,
  attendees: event.attendees?.map((person) => person.emailAddress?.address),
  organiser: event.isOrganizer ? "the person" : event.organizer?.emailAddress?.address,
  myAnswer: event.isOrganizer ? undefined : event.responseStatus?.response,
  ...(event.isAllDay ? { allDay: true } : {}),
  ...(event.showAs === "free" ? { blocksTime: false } : {}),
  // One occurrence of a repeating event names the series, for its other occurrences (D-42).
  ...(event.seriesMasterId ? { repeats: event.seriesMasterId } : {})
});
const FIELDS = "subject,start,end,location,attendees,isOrganizer,organizer,responseStatus,isAllDay,showAs,seriesMasterId";

/**
 * Whether an event can be placed on a day: one that isn't removed or cancelled and has no start (a provider can send
 * one) is left out of every read, never handed on to fail a calendar's sync or a bot's read.
 */
const placeable = (event) => Boolean(event["@removed"] || event.isCancelled || event.start?.dateTime);

/** What a change left on the calendar, for the bot's report. */
const booked = (event, timeZone) => ({
  // Its id and version, which an app keeping the calendar in sync keeps (D-215, D-253).
  id: event.id,
  etag: event["@odata.etag"] || event.changeKey || "",
  title: event.subject,
  start: event.start?.dateTime && localTime(`${event.start.dateTime.slice(0, 19)}Z`, timeZone),
  end: event.end?.dateTime && localTime(`${event.end.dateTime.slice(0, 19)}Z`, timeZone),
  timeZone,
  link: event.webLink,
  guests: (event.attendees || []).map((person) => ({ email: person.emailAddress?.address, answer: person.status?.response }))
});
const IN_UTC = { prefer: 'outlook.timezone="UTC"' };
/** A message's body as plain text, not HTML. */
const AS_TEXT = { prefer: 'outlook.body-content-type="text"' };

/** How many pages of a calendar's events one read follows (100 each): 1,000 events, beyond which it says so. */
const EVENT_PAGES = 10;
/** How many pages of a list of calendars or contact folders one read follows, beyond which it says so. */
const LIST_PAGES = 10;

/**
 * Every page of a list Graph answers a page at a time (`@odata.nextLink`), up to LIST_PAGES: its entries, and `more`
 * when pages were left.
 */
async function everyPage(key, url) {
  const value = [];
  let next = url;
  for (let page = 0; next && page < LIST_PAGES; page += 1) {
    const answer = await call(key, next);
    value.push(...(answer.value || []));
    next = answer["@odata.nextLink"] || "";
  }
  return { value, more: Boolean(next) };
}

/**
 * Events on every calendar the person has, between two local times, every page of each (Graph's `@odata.nextLink`);
 * `incomplete` when a calendar had more than one read takes (EVENT_PAGES), so nobody calls its later days free.
 */
export async function calendarEvents(key, { from, to, timeZone }) {
  const { value: calendars, more: moreCalendars } = await everyPage(key, "/calendars?$select=id,name");
  const query = new URLSearchParams({
    startDateTime: `${utc(from, timeZone)}Z`,
    endDateTime: `${utc(to, timeZone)}Z`,
    $top: "100",
    $orderby: "start/dateTime",
    $select: FIELDS
  });
  const lists = await Promise.all(calendars.map(async (calendar) => {
    const events = [];
    let next = `/calendars/${encodeURIComponent(calendar.id)}/calendarView?${query}`;
    let unread = false;
    for (let page = 0; next && page < EVENT_PAGES; page += 1) {
      // A calendar that can't be read is named, never left out quietly (calendarIncomplete).
      const answer = await call(key, next, { headers: IN_UTC }).catch(unlessBusy({ unread: true }));
      unread ||= Boolean(answer.unread);
      events.push(...(answer.value || []).filter(placeable).map((event) => toEvent(calendar, event, timeZone)));
      next = answer["@odata.nextLink"] || "";
    }
    return { events, more: Boolean(next), unread: unread ? calendar.name || calendar.id : null };
  }));
  const events = lists.flatMap((list) => list.events).sort((a, b) => a.start.localeCompare(b.start));
  // A person with more calendars than a read lists: the ones left out are unseen, so the read isn't whole.
  return { timeZone, events, ...calendarIncomplete([...lists, { more: moreCalendars, unread: null }]) };
}

/** The calendars the person has, with whose they are and whether they may change them (D-42), every page of them. */
export async function listCalendars(key) {
  const { value } = await everyPage(key, "/calendars?$select=id,name,isDefaultCalendar,canEdit,owner,hexColor");
  return value.map((calendar) => ({
    id: calendar.id,
    name: calendar.name,
    ...(calendar.isDefaultCalendar ? { primary: true } : {}),
    owner: calendar.owner?.address,
    access: calendar.canEdit ? "writer" : "reader",
    ...(calendar.hexColor ? { colour: calendar.hexColor } : {})
  }));
}

// Graph's subscriptions are the account's, not under /me.
const SUBSCRIPTIONS = "https://graph.microsoft.com/v1.0/subscriptions";
// Graph keeps a calendar's subscription at most 4230 minutes; asked for a little less, renewed before it ends.
const SUBSCRIPTION_MINUTES = 4200;
// The stretch a delta read follows (Graph's calendarView delta needs one): a month back, two years ahead.
const DELTA_BACK_DAYS = 30;
const DELTA_AHEAD_DAYS = 730;
/** An Outlook time (UTC, no offset, as `IN_UTC` asks) as an app keeps it: the day for an all-day event, else the moment. */
const syncedTime = (time, allDay) => (allDay ? String(time?.dateTime || "").slice(0, 10) : time?.dateTime ? `${time.dateTime.slice(0, 19)}Z` : "");
/** One Outlook event as an app keeps it in sync (D-246), in the shape Google's `calendarChanges` gives. */
const synced = (event) => (event["@removed"]
  ? { id: event.id, etag: "", cancelled: true, title: "", start: "", end: "", location: "", description: "" }
  : {
      id: event.id,
      etag: event["@odata.etag"] || event.changeKey || "",
      cancelled: event.isCancelled === true,
      title: event.subject || "",
      start: syncedTime(event.start, event.isAllDay),
      end: syncedTime(event.end, event.isAllDay),
      location: event.location?.displayName || "",
      description: event.bodyPreview || ""
    });

/**
 * Whether `link` is Graph's own delta address for one collection under /me, as Graph gives it for a next page or the
 * next read: `https://graph.microsoft.com/v1.0/me/<collection>/<id>/<tail>` (the id plain or percent-encoded, or in
 * Graph's key form `<collection>('<id>')`), or with no id `…/me/<collection>/<tail>`; Graph's words in any case. A page or
 * sync token comes back from an app's script or a bot, and the account's key goes with it: one naming anything else
 * (the person's mail, another calendar, another user) would be read as this collection's changes (2026-12-06).
 * @param {string} link
 * @param {{ collection: string, id: string | null, tail: string }} place
 */
function isDeltaOf(link, { collection, id, tail }) {
  let url;
  try {
    url = new URL(String(link));
  } catch {
    return false;
  }
  if (url.origin !== GRAPH_ORIGIN || url.username || url.password || url.hash) return false;
  let parts;
  try {
    parts = url.pathname.split("/").map(decodeURIComponent);
  } catch {
    return false;
  }
  const [blank, version, me, ...rest] = parts;
  const words = (list) => list.join("/").toLowerCase();
  if (blank !== "" || version !== "v1.0" || String(me).toLowerCase() !== "me") return false;
  if (id === null) return words(rest) === `${collection}/${tail}`.toLowerCase();
  const keyed = /^([^(]+)\('(.*)'\)$/su.exec(rest[0] || "");
  const [name, given, after] = keyed ? [keyed[1], keyed[2].replace(/''/gu, "'"), rest.slice(1)] : [rest[0], rest[1], rest.slice(2)];
  return String(name).toLowerCase() === collection.toLowerCase() && given === id && words(after) === tail.toLowerCase();
}

/** The month a moment is in, counted from year 0 (UTC). */
const monthOf = (now) => new Date(now).getUTCFullYear() * 12 + new Date(now).getUTCMonth();
/**
 * Graph's delta link from a place this month's read gave (`m<month>~<link>`), or null: a place from an earlier month, or
 * one kept before places were marked, is read whole again, so the stretch it follows moves on with time.
 */
function deltaFrom(place, now) {
  const [, month, link] = /^m(\d+)~(.*)$/su.exec(String(place)) || [];
  return month !== undefined && Number(month) === monthOf(now) ? link : null;
}

/**
 * One page of what changed in an Outlook calendar (D-246), as Google's `calendarChanges` answers: with no token, its events
 * from a month back to two years ahead (Graph's calendarView delta); `pageToken` is the page Graph named next
 * (`@odata.nextLink`), `syncToken` the link to ask from next time (`@odata.deltaLink`), marked with the month it was read
 * in. Graph's delta keeps the stretch of its first read, so a place from an earlier month answers `expired` and the
 * calendar comes again whole with this month's stretch, as a CalDAV calendar's week does (2026-12-05). `expired` too when
 * Graph forgot it (410): the app reads it all again. A page or a place that isn't this calendar's own delta address
 * (isDeltaOf) answers `expired` too, before anything is asked, so the calendar is read afresh (2026-12-06).
 */
export async function calendarChanges(key, { calendarId, syncToken = "", pageToken = "", pageSize = 50 }) {
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 250);
  const now = Date.now();
  const expired = { expired: true, events: [], nextPageToken: "", syncToken: "" };
  const own = (link) => isDeltaOf(link, { collection: "calendars", id: String(calendarId), tail: "calendarView/delta" });
  if (pageToken && !own(pageToken)) return expired;
  const since = !pageToken && syncToken ? deltaFrom(syncToken, now) : "";
  if (since === null || (since && !own(since))) return expired;
  const window = new URLSearchParams({
    startDateTime: new Date(now - DELTA_BACK_DAYS * 86400000).toISOString(),
    endDateTime: new Date(now + DELTA_AHEAD_DAYS * 86400000).toISOString()
  });
  const url = pageToken || since || `/calendars/${encodeURIComponent(calendarId)}/calendarView/delta?${window}`;
  let answer;
  try {
    answer = await call(key, url, { headers: { prefer: `odata.maxpagesize=${size}, ${IN_UTC.prefer}` } });
  } catch (error) {
    if (error?.status === 410) return expired;
    throw error;
  }
  const delta = answer["@odata.nextLink"] ? "" : answer["@odata.deltaLink"] || "";
  return {
    expired: false,
    events: (answer.value || []).filter(placeable).map(synced),
    nextPageToken: answer["@odata.nextLink"] || "",
    syncToken: delta ? `m${monthOf(now)}~${delta}` : ""
  };
}

/**
 * Asks Graph to tell `address` when an Outlook calendar's events change (D-246): a subscription whose `clientState` is
 * the token each notice must carry, for up to SUBSCRIPTION_MINUTES. Graph first checks the address answers its
 * validation token. Answers as Google's `watchCalendar`: the subscription's id, what it watches and when it ends. The
 * calendar's id is written into the subscription's resource path as Graph gave it, so one that could reach out of that
 * calendar (a "." or ".." part, a query, a fragment, a space or backslash) is refused before anything is sent (2026-12-06).
 */
export async function watchCalendar(key, { calendarId, address, channelToken }) {
  const resource = `/me/calendars/${calendarId}/events`;
  if (!calendarId || hasDotSegment(resource) || /[?#\s\\]/u.test(String(calendarId))) {
    throw new ConnectedAppError("That isn't one of this account's calendars.");
  }
  const answer = await call(key, SUBSCRIPTIONS, {
    method: "POST",
    body: JSON.stringify({
      changeType: "created,updated,deleted",
      notificationUrl: address,
      resource,
      expirationDateTime: new Date(Date.now() + SUBSCRIPTION_MINUTES * 60000).toISOString(),
      clientState: channelToken
    })
  });
  return { channelId: answer.id, resourceId: answer.resource || "", ends: answer.expirationDateTime ? new Date(answer.expirationDateTime).toISOString() : "" };
}

/** Ends a subscription watchCalendar made. */
export async function stopWatching(key, { channelId }) {
  await call(key, `${SUBSCRIPTIONS}/${encodeURIComponent(channelId)}`, { method: "DELETE" });
  return { stopped: true };
}

/** The occurrences of a repeating event between two local times, in the person's zone. */
export async function eventOccurrences(key, { eventId, from, to, timeZone }) {
  const query = new URLSearchParams({
    startDateTime: `${utc(from, timeZone)}Z`,
    endDateTime: `${utc(to, timeZone)}Z`,
    $top: "100",
    $select: FIELDS
  });
  // Every page (`@odata.nextLink`), up to EVENT_PAGES: a stretch with more says so, as a calendar's read does.
  const events = [];
  let next = `/events/${encodeURIComponent(eventId)}/instances?${query}`;
  for (let page = 0; next && page < EVENT_PAGES; page += 1) {
    const answer = await call(key, next, { headers: IN_UTC });
    events.push(...(answer.value || []).filter(placeable).map((event) => toEvent(null, event, timeZone)));
    next = answer["@odata.nextLink"] || "";
  }
  return { timeZone, events, ...(next ? { incomplete: true } : {}) };
}

export async function getCalendarEvent(key, { eventId, timeZone }) {
  return toEvent(null, await call(key, `/events/${encodeURIComponent(eventId)}?$select=${FIELDS}`, { headers: IN_UTC }), timeZone);
}

/** A new event on the person's main calendar; Outlook sends the invitations itself. */
export async function addCalendarEvent(key, { calendarId = "", title, start, end, timeZone, location, description, attendees = [] }) {
  const event = await call(key, calendarId ? `/calendars/${encodeURIComponent(calendarId)}/events` : "/events", {
    method: "POST",
    headers: IN_UTC,
    body: JSON.stringify({
      subject: title,
      start: { dateTime: utc(start, timeZone), timeZone: "UTC" },
      end: { dateTime: utc(end, timeZone), timeZone: "UTC" },
      ...(location ? { location: { displayName: location } } : {}),
      ...(description ? { body: { contentType: "text", content: description } } : {}),
      ...(attendees.length ? { attendees: attendees.map((address) => ({ emailAddress: { address }, type: "required" })) } : {})
    })
  });
  return booked(event, timeZone);
}

/** Moving or retitling an event, or inviting more people to it; Outlook tells the guests. */
export async function changeCalendarEvent(key, { eventId, title, start, end, location, description, attendees = [], timeZone }) {
  const current = await call(key, `/events/${encodeURIComponent(eventId)}?$select=attendees`);
  const known = (current.attendees || []).map((person) => person.emailAddress?.address);
  const event = await call(key, `/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    headers: IN_UTC,
    body: JSON.stringify({
      ...(title ? { subject: title } : {}),
      ...(start ? { start: { dateTime: utc(start, timeZone), timeZone: "UTC" } } : {}),
      ...(end ? { end: { dateTime: utc(end, timeZone), timeZone: "UTC" } } : {}),
      ...(location !== undefined ? { location: { displayName: location } } : {}),
      ...(description !== undefined ? { body: { contentType: "text", content: description } } : {}),
      ...(attendees.length
        ? {
            attendees: [
              ...(current.attendees || []),
              ...attendees.filter((address) => !known.includes(address)).map((address) => ({ emailAddress: { address }, type: "required" }))
            ]
          }
        : {})
    })
  });
  return booked(event, timeZone);
}

/** Removing an event; for a meeting the person organised, Outlook sends the guests a cancellation. */
export async function deleteCalendarEvent(key, { eventId }) {
  await call(key, `/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
}

// Yes, no or maybe to an invitation; the organiser is told.
const OUTLOOK_ANSWERS = { accept: "accept", decline: "decline", maybe: "tentativelyAccept" };
export async function answerInvitation(key, { eventId, answer }) {
  await call(key, `/events/${encodeURIComponent(eventId)}/${OUTLOOK_ANSWERS[answer]}`, {
    method: "POST",
    body: JSON.stringify({ sendResponse: true })
  });
}

/** Addresses as Graph lists them, and as it takes them. */
const addresses = (list) => (list || []).map((entry) => entry.emailAddress?.address).filter(Boolean).join(", ");
const recipients = (list = []) => list.map((address) => ({ emailAddress: { address } }));

const sender = (message) => {
  const from = message.from?.emailAddress;
  return from ? `${from.name || ""} <${from.address || ""}>`.trim() : "";
};

// Gmail's in: words as Outlook's own folders; any other name is one of the person's folders.
const FOLDERS = {
  inbox: "inbox",
  spam: "junkemail",
  junk: "junkemail",
  trash: "deleteditems",
  bin: "deleteditems",
  sent: "sentitems",
  drafts: "drafts",
  archive: "archive"
};

/** How many pages of a search's matches (25 each) one search reads at most to find its 10: 100, as search_email says. */
const SEARCH_PAGES = 4;

/**
 * The newest `most` messages Gmail's search words match in Outlook, each with the fields `select` names, and whether
 * the read stopped before their end (`stopped`). Outlook doesn't understand Gmail's search words, so the common ones are
 * turned into filters: newer_than:Nd, is:unread, from:, subject: and in: (a folder). Anything else is Outlook's own
 * search.
 */
async function matching(key, query, { most, select }) {
  let words = String(query);
  const take = (pattern) => {
    const found = pattern.exec(words);
    if (found) words = words.replace(found[0], " ");
    return found;
  };
  const days = take(/newer_than:(\d+)d/iu);
  const unread = take(/is:unread/iu);
  const from = take(/from:("[^"]+"|\S+)/iu);
  const subject = take(/subject:("[^"]+"|\S+)/iu);
  const inFolder = take(/in:("[^"]+"|\S+)/iu)?.[1].replace(/"/gu, "");
  const folder = inFolder ? FOLDERS[inFolder.toLowerCase()] || await folderId(key, inFolder) : null;
  const rest = [from && `from:${from[1]}`, subject && `subject:${subject[1]}`, words.trim()].filter(Boolean).join(" ");
  const since = days ? new Date(Date.now() - Number(days[1]) * 86400000) : null;
  // A search asks Outlook for the date too (its words' `received>=`), so its matches are all recent; the moment, finer
  // than a day, is kept below.
  const searched = [rest, since && `received>=${since.toISOString().slice(0, 10)}`].filter(Boolean).join(" ");
  const where = folder ? `/mailFolders/${encodeURIComponent(folder)}/messages` : "/messages";
  const filter = [since && `receivedDateTime ge ${since.toISOString()}`, unread && "isRead eq false"].filter(Boolean).join(" and ");
  const kept = (message) => (!since || new Date(message.receivedDateTime) >= since) && (!unread || !message.isRead);
  if (!rest) {
    const answer = await call(
      key,
      `/mailFolders/${encodeURIComponent(folder || "inbox")}/messages?$top=${most}&$orderby=receivedDateTime desc&$select=${select}` +
          (filter ? `&$filter=${encodeURIComponent(filter)}` : "")
    );
    return { found: answer.value || [], stopped: Boolean(answer["@odata.nextLink"]) };
  }
  // Graph refuses $filter beside $search, so a search's matches are narrowed by the moment and unread here: its pages
  // (25 each, newest first) are read on until `most` are kept or none are left, up to SEARCH_PAGES, past which it says it
  // stopped, so a short list is never taken for all of them.
  const found = [];
  let next = `${where}?$search=${encodeURIComponent(`"${searched.replace(/"/gu, "")}"`)}&$top=25&$select=${select}`;
  for (let page = 0; next && found.length < most && page < SEARCH_PAGES; page += 1) {
    const answer = await call(key, next);
    found.push(...(answer.value || []).filter(kept));
    next = answer["@odata.nextLink"] || "";
  }
  // Past `most` kept, or a next page Graph names, more may match: even `most` exactly, with a page behind them.
  return { found: found.slice(0, most), stopped: found.length > most || Boolean(next) };
}

/**
 * Gmail's search words in Outlook (`matching`): the newest 10 matches. A list it stopped reading before it had 10 or
 * reached the matches' end says so (`more: true` on the list), as a full 10 may have more behind it.
 */
export async function searchEmail(key, query = "") {
  const { found, stopped } = await matching(key, query, { most: 10, select: "id,from,subject,receivedDateTime,bodyPreview,isRead" });
  const emails = found.map((message) => ({
    id: message.id,
    from: sender(message),
    subject: message.subject || "",
    date: message.receivedDateTime,
    snippet: message.bodyPreview || "",
    unread: !message.isRead
  }));
  return stopped && found.length < 10 ? Object.assign(emails, { more: true }) : emails;
}

/**
 * The ids of the newest `most` messages Gmail's search words match (`matching`), for sorting them all by the words
 * (organise_email's query), and whether more may match (`more`). In the inbox unless the words name a folder: Outlook's
 * search of the whole mailbox reaches Sent Items, Deleted Items and Junk too, which a sort by words never means (an
 * undo that moves back to the inbox would bring them in), as Gmail's list leaves the bin and spam out.
 */
export async function emailIds(key, query, most) {
  const where = /(^|\s)in:/iu.test(query) ? query : `${query} in:inbox`;
  const { found, stopped } = await matching(key, where, { most, select: "id,receivedDateTime,isRead" });
  return { ids: found.map((message) => message.id), more: stopped };
}

/**
 * The most emails one sort by search words takes, where fewer than organise_email's own (googleApps.js): none here, as
 * Outlook's slowest pace lets 500 calls go at once, so 100 sorted (20 a $batch) never wait past a request's turn.
 */
export const sortMost = () => null;

/**
 * Words for the emails a sort by search words would leave as they are (googleApps.js): none yet, as Outlook's words,
 * as matching reads them, have no "not flagged" or "not in a category", so starring or labelling by words here takes
 * every match.
 */
export const unsortedWords = () => "";

/**
 * The mail that arrived in the inbox since `since` (a Date), newest first, up to 10: each one's id,
 * sender, subject and when it came. For a sign-in code the site has just sent.
 */
export async function recentEmails(key, since) {
  const filter = `receivedDateTime ge ${since.toISOString()}`;
  const { value = [] } = await call(
    key,
    `/mailFolders/inbox/messages?$top=10&$orderby=receivedDateTime desc&$select=id,from,subject,receivedDateTime&$filter=${encodeURIComponent(filter)}`
  );
  return value.map((message) => ({ id: message.id, from: sender(message), subject: message.subject || "", date: message.receivedDateTime }));
}

/** The messages a mail read hands at most, and when it isn't told. */
const ARRIVED_MOST = 50;
const ARRIVED_PAGE = 25;

/**
 * What arrived in a mailbox since `position` (the mail interface, D-256): a folder, the inbox unless named, its messages
 * received at or after the position's time, oldest first, those at that very time already handed out left out; at most
 * `pageSize` a read. No position starts now, with nothing. The position is `<time>|<ids received at that time>`.
 */
export async function mailArrived(key, { mailbox = "inbox", position = "", pageSize = ARRIVED_PAGE }) {
  if (!position) return { messages: [], position: `${new Date().toISOString()}|`, more: false };
  const [from, seenIds = ""] = String(position).split("|");
  if (Number.isNaN(Date.parse(from))) throw new ConnectedAppError("That isn't a position a mail read answered: start again with none.");
  const seen = new Set(seenIds.split(",").filter(Boolean));
  const size = Math.min(Math.max(Number(pageSize) || ARRIVED_PAGE, 1), ARRIVED_MOST);
  const filter = encodeURIComponent(`receivedDateTime ge ${new Date(from).toISOString()}`);
  const select = "$select=id,conversationId,from,toRecipients,subject,receivedDateTime,bodyPreview,isRead";
  // One more than the page, and the ones already handed out, so a full page says there is more.
  const { value = [] } = await call(
    key,
    `/mailFolders/${encodeURIComponent(mailbox)}/messages?$filter=${filter}&$orderby=receivedDateTime asc&$top=${size + seen.size + 1}&${select}`
  );
  const fresh = value.filter((message) => !seen.has(message.id));
  const messages = fresh.slice(0, size).map((message) => ({
    id: message.id,
    threadId: message.conversationId || "",
    from: sender(message),
    to: addresses(message.toRecipients),
    subject: message.subject || "",
    received: new Date(message.receivedDateTime).toISOString(),
    snippet: message.bodyPreview || "",
    unread: !message.isRead
  }));
  const last = messages.at(-1);
  if (!last) return { messages, position: String(position), more: false };
  // The ids at the last message's time: those handed out before, if it is the same time, and this read's.
  const atLast = messages.filter((message) => message.received === last.received).map((message) => message.id);
  const kept = last.received === new Date(from).toISOString() ? [...seen, ...atLast] : atLast;
  return { messages, position: `${last.received}|${[...new Set(kept)].join(",")}`, more: fresh.length > size };
}

export async function readEmail(key, id) {
  const message = await call(
    key,
    `/messages/${encodeURIComponent(id)}?$select=from,toRecipients,ccRecipients,replyTo,subject,receivedDateTime,body`,
    { headers: AS_TEXT }
  );
  return {
    id,
    from: sender(message),
    replyTo: addresses(message.replyTo) || undefined,
    to: addresses(message.toRecipients),
    cc: addresses(message.ccRecipients) || undefined,
    subject: message.subject || "",
    date: message.receivedDateTime,
    text: String(message.body?.content || "").slice(0, 40000)
  };
}

/**
 * A plain-text email from the person's own Outlook, as they approved it on the draft card.
 * A reply goes out as Outlook's own reply, so it stays in the original's conversation.
 */
export async function sendEmail(key, { to, cc = [], subject, text, inReplyTo }) {
  if (inReplyTo?.id) {
    await call(key, `/messages/${encodeURIComponent(inReplyTo.id)}/reply`, {
      method: "POST",
      body: JSON.stringify({ message: { toRecipients: recipients(to), ccRecipients: recipients(cc) }, comment: text })
    });
    return {};
  }
  await call(key, "/sendMail", {
    method: "POST",
    body: JSON.stringify({
      message: {
        subject: subject || "",
        body: { contentType: "Text", content: text },
        toRecipients: recipients(to),
        ccRecipients: recipients(cc)
      },
      saveToSentItems: true
    })
  });
  return {};
}

// The rest of the mailbox (D-42), as Gmail's calls do it: who the account is, its
// folders (Outlook's labels), whole conversations, drafts saved in Outlook, sorting mail, folders
// themselves, and forwarding.

export async function mailAccount(key) {
  const me = await call(key, "?$select=displayName,mail,userPrincipalName");
  const address = me.mail || me.userPrincipalName;
  return { address, name: me.displayName || undefined, sendAs: [{ address, default: true }] };
}

/** How many folders one listing reads, every page and every level of them: beyond it, a list says it stopped. */
const FOLDER_LIMIT = 1000;
// How many of one level's listings are asked for at once: a mailbox of many folders isn't asked for all of them together.
const LISTINGS_AT_ONCE = 5;

/**
 * One listing of folders (the top level, or the folders inside one), its pages one after another until it has `room`
 * folders: each `{ folder, name }`, and whether a page of it was left unread.
 */
async function folderListing(key, { url, path }, room) {
  const found = [];
  let next = url;
  while (next && found.length < room) {
    const answer = await call(key, next);
    for (const folder of answer.value || []) found.push({ folder, name: path ? `${path}/${folder.displayName}` : folder.displayName });
    next = answer["@odata.nextLink"] || "";
  }
  return { found, unread: Boolean(next) };
}

/**
 * Every folder in the mailbox, as `{ labels }`: each page of the top level (Graph's `@odata.nextLink`), then the folders
 * inside each, level by level, a level's listings asked for a few at once and kept in their order. A folder inside
 * another is named by its path, "Projects/2026", as Gmail names nested labels. A mailbox of more than FOLDER_LIMIT
 * lists the first of them with `more` saying there are others, as the Drive tools' lists do (driveTools.js).
 */
export async function mailLabels(key) {
  const select = "$top=100&$select=id,displayName,unreadItemCount,totalItemCount,childFolderCount";
  const folders = [];
  let level = [{ url: `/mailFolders?${select}`, path: "" }];
  // Whether a listing, a page or a level was left unread at the limit.
  let stopped = false;
  while (level.length && !stopped) {
    const inside = [];
    for (let at = 0; at < level.length; at += LISTINGS_AT_ONCE) {
      const room = FOLDER_LIMIT - folders.length;
      if (room <= 0) {
        stopped = true;
        break;
      }
      // Each listing may fill the room left before them: what's past the limit is cut below, in the walk's order.
      const listings = await Promise.all(level.slice(at, at + LISTINGS_AT_ONCE).map((listing) => folderListing(key, listing, room)));
      for (const { found, unread } of listings) {
        stopped ||= unread;
        for (const { folder, name } of found) {
          folders.push({ id: folder.id, name, unread: folder.unreadItemCount, total: folder.totalItemCount });
          if (folder.childFolderCount) inside.push({ url: `/mailFolders/${encodeURIComponent(folder.id)}/childFolders?${select}`, path: name });
        }
      }
    }
    level = inside;
    if (level.length && folders.length >= FOLDER_LIMIT) stopped = true;
  }
  if (!stopped && folders.length <= FOLDER_LIMIT) return { labels: folders };
  folders.length = Math.min(folders.length, FOLDER_LIMIT);
  return { labels: folders, more: `This mailbox has more folders than these ${FOLDER_LIMIT}: say so, and name the one you want by its name or path.` };
}

export async function mailFilters() {
  throw new ConnectedAppError("Outlook's mail rules can't be read through Mercbot; this is for Gmail. Say so in a line.");
}

/** The most of a conversation one read gives: its newest, beyond which it says older ones were left out. */
const THREAD_MOST = 50;

/**
 * The conversation a message belongs to, oldest first: its newest THREAD_MOST, asked newest first (Graph orders by a
 * field only when its filter names it first, so the filter starts with every time), and `incomplete` when there were more.
 */
export async function readThread(key, id) {
  const { conversationId, subject } = await call(key, `/messages/${encodeURIComponent(id)}?$select=conversationId,subject`);
  const filter = `receivedDateTime ge 1900-01-01T00:00:00Z and conversationId eq '${String(conversationId).replace(/'/gu, "''")}'`;
  const answer = await call(
    key,
    `/messages?$filter=${encodeURIComponent(filter)}&$orderby=${encodeURIComponent("receivedDateTime desc")}` +
      `&$top=${THREAD_MOST}&$select=id,from,toRecipients,receivedDateTime,body`,
    { headers: AS_TEXT }
  );
  const messages = (answer.value || [])
    .sort((a, b) => String(a.receivedDateTime).localeCompare(String(b.receivedDateTime)))
    .map((message) => ({
      id: message.id,
      from: sender(message),
      to: addresses(message.toRecipients),
      date: message.receivedDateTime,
      text: String(message.body?.content || "").slice(0, 8000)
    }));
  return { subject: subject || "", messages, ...(answer["@odata.nextLink"] ? { incomplete: true } : {}) };
}

/** The Drafts folder's first `limit` drafts. */
export async function listDrafts(key, limit = 20) {
  const { value = [] } = await call(key, `/mailFolders/drafts/messages?$top=${Number(limit)}&$select=id,toRecipients,subject,bodyPreview`);
  return value.map((draft) => ({
    id: draft.id,
    to: addresses(draft.toRecipients),
    subject: draft.subject || "",
    snippet: draft.bodyPreview || ""
  }));
}

export async function readDraft(key, id) {
  const draft = await call(key, `/messages/${encodeURIComponent(id)}?$select=id,toRecipients,ccRecipients,subject,body,isDraft`, {
    headers: AS_TEXT
  });
  if (!draft.isDraft) throw new ConnectedAppError("That message isn't a draft.");
  return {
    id: draft.id,
    to: addresses(draft.toRecipients),
    cc: addresses(draft.ccRecipients) || undefined,
    subject: draft.subject || "",
    text: String(draft.body?.content || "").slice(0, 8000)
  };
}

/** Files onto a draft ({ name, type, data }, an app's draft carrying a record's files, D-140), each as Outlook takes one. */
async function attachTo(key, id, attachments = []) {
  for (const file of attachments) {
    await call(key, `/messages/${encodeURIComponent(id)}/attachments`, {
      method: "POST",
      body: JSON.stringify({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: file.name,
        contentType: file.type || "application/octet-stream",
        contentBytes: Buffer.from(file.data).toString("base64")
      })
    });
  }
}

export async function createDraft(key, { to = [], cc = [], subject, text, attachments = [] }) {
  const draft = await call(key, "/messages", {
    method: "POST",
    body: JSON.stringify({
      subject: subject || "",
      body: { contentType: "Text", content: text || "" },
      toRecipients: recipients(to),
      ccRecipients: recipients(cc)
    })
  });
  await attachTo(key, draft.id, attachments);
  return { id: draft.id };
}

export async function updateDraft(key, id, change) {
  await readDraft(key, id);
  const patch = {
    ...(change.to ? { toRecipients: recipients(change.to) } : {}),
    ...(change.cc ? { ccRecipients: recipients(change.cc) } : {}),
    ...(change.subject !== undefined ? { subject: change.subject } : {}),
    ...(change.text !== undefined ? { body: { contentType: "Text", content: change.text } } : {})
  };
  const draft = await call(key, `/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  await attachTo(key, draft.id || id, change.attachments);
  return { id: draft.id || id, subject: draft.subject };
}

export async function deleteDraft(key, id) {
  await readDraft(key, id);
  await call(key, `/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function sendDraft(key, id) {
  await readDraft(key, id);
  await call(key, `/messages/${encodeURIComponent(id)}/send`, { method: "POST" });
  return { id };
}

/** A folder by its name (or id), as the person calls it, or one of Outlook's own by its role. */
async function folderId(key, name) {
  const wanted = String(name || "").trim().toLowerCase();
  const folders = (await mailLabels(key)).labels;
  const found =
    folders.find((folder) => folder.id.toLowerCase() === wanted || folder.name.toLowerCase() === wanted) ||
    folders.find((folder) => folder.name.split("/").at(-1).toLowerCase() === wanted);
  if (!found) throw new ConnectedAppError(`There's no folder called ${name} in this mailbox; mail_account's labels lists them.`);
  return found.id;
}

/** Sorting one message: each action and, with undo, its reverse. Moving gives the message a new id. */
export async function organiseEmail(key, id, { action, undo = false, label }) {
  const url = `/messages/${encodeURIComponent(id)}`;
  const move = async (destinationId) => ({
    id: (await call(key, `${url}/move`, { method: "POST", body: JSON.stringify({ destinationId }) })).id
  });
  const patch = async (change) => {
    await call(key, url, { method: "PATCH", body: JSON.stringify(change) });
    return { id };
  };
  if (action === "bin") return move(undo ? "inbox" : "deleteditems");
  if (action === "archive") return move(undo ? "inbox" : "archive");
  if (action === "spam") return move(undo ? "inbox" : "junkemail");
  if (action === "mark_read") return patch({ isRead: !undo });
  if (action === "star") return patch({ flag: { flagStatus: undo ? "notFlagged" : "flagged" } });
  if (action === "move") return move(undo ? "inbox" : await folderId(key, label));
  if (action === "label") {
    const { categories = [] } = await call(key, `${url}?$select=categories`);
    const rest = categories.filter((category) => category.toLowerCase() !== String(label).toLowerCase());
    return patch({ categories: undo ? rest : [...rest, label] });
  }
  throw new ConnectedAppError(`Outlook can't ${action}.`);
}

/**
 * Sorting several messages as organiseEmail sorts one, in one Graph `$batch` request for every 20 (graphBatch), never a
 * request for each; a folder named is looked up once, and a label reads every message's categories in one batch, then
 * changes them in another. Moving gives each message a new id, which is answered, in the order given.
 * @param {import("./connectedApps.js").AppKey} key
 * @param {string[]} ids
 * @param {{ action: string, undo?: boolean, label?: string }} args
 */
export async function organiseEmails(key, ids, { action, undo = false, label }) {
  const url = (id) => `/messages/${encodeURIComponent(id)}`;
  // Some done and some refused says how many were done, with their ids now (batchDone).
  const move = async (destinationId) => ({
    ids: batchDone(await graphBatch(key, ids.map((id) => ({ method: "POST", url: `${url(id)}/move`, body: { destinationId } }))), ids).map((moved) => moved.id)
  });
  const patch = async (change) => {
    batchDone(await graphBatch(key, ids.map((id, index) => ({ method: "PATCH", url: url(id), body: typeof change === "function" ? change(index) : change }))), ids);
    return { ids: [...ids] };
  };
  if (action === "bin") return move(undo ? "inbox" : "deleteditems");
  if (action === "archive") return move(undo ? "inbox" : "archive");
  if (action === "spam") return move(undo ? "inbox" : "junkemail");
  if (action === "mark_read") return patch({ isRead: !undo });
  if (action === "star") return patch({ flag: { flagStatus: undo ? "notFlagged" : "flagged" } });
  if (action === "move") return move(undo ? "inbox" : await folderId(key, label));
  if (action === "label") {
    const read = allDone(await graphBatch(key, ids.map((id) => ({ method: "GET", url: `${url(id)}?$select=categories` }))));
    return patch((index) => {
      const rest = (read[index].categories || []).filter((category) => category.toLowerCase() !== String(label).toLowerCase());
      return { categories: undo ? rest : [...rest, label] };
    });
  }
  throw new ConnectedAppError(`Outlook can't ${action}.`);
}

export async function createLabel(key, name) {
  const folder = await call(key, "/mailFolders", { method: "POST", body: JSON.stringify({ displayName: name }) });
  return { id: folder.id, name: folder.displayName };
}

export async function renameLabel(key, name, newName) {
  const folder = await call(key, `/mailFolders/${encodeURIComponent(await folderId(key, name))}`, {
    method: "PATCH",
    body: JSON.stringify({ displayName: newName })
  });
  return { id: folder.id, name: folder.displayName };
}

/** Deleting an Outlook folder moves it, with its mail, to Deleted Items. */
export async function deleteLabel(key, name) {
  await call(key, `/mailFolders/${encodeURIComponent(await folderId(key, name))}`, { method: "DELETE" });
}

/** Outlook's own forward, which keeps the original's attachments. */
export async function forwardEmail(key, id, { to, note = "" }) {
  const { subject = "" } = await call(key, `/messages/${encodeURIComponent(id)}?$select=subject`);
  await call(key, `/messages/${encodeURIComponent(id)}/forward`, {
    method: "POST",
    body: JSON.stringify({ comment: note, toRecipients: recipients(to) })
  });
  return { subject: /^fw:/iu.test(subject) ? subject : `FW: ${subject}` };
}

/** An Outlook address as one line. */
const addressLine = (address) => [address?.street, address?.city, address?.state, address?.postalCode, address?.countryOrRegion].filter(Boolean).join(", ");
/** One Outlook contact as an app keeps a contact in sync (the contacts layer, D-249), in Google's shape. */
function syncedContact(contact) {
  if (contact["@removed"]) return { id: contact.id, etag: "", removed: true, name: "", firstName: "", lastName: "", emails: [], phones: [], organisation: "", role: "", address: "", birthday: "" };
  return {
    id: contact.id,
    etag: contact["@odata.etag"] || contact.changeKey || "",
    removed: false,
    name: contact.displayName || "",
    firstName: contact.givenName || "",
    lastName: contact.surname || "",
    emails: (contact.emailAddresses || []).map((entry) => entry.address).filter(Boolean),
    phones: [contact.mobilePhone, ...(contact.businessPhones || []), ...(contact.homePhones || [])].filter(Boolean),
    organisation: contact.companyName || "",
    role: contact.jobTitle || "",
    address: addressLine(contact.businessAddress) || addressLine(contact.homeAddress) || addressLine(contact.otherAddress),
    birthday: contact.birthday ? String(contact.birthday).slice(0, 10) : ""
  };
}

/** The person's address books (the contacts layer, D-249): their main Contacts, then the folders they made. */
export async function addressBooks(key) {
  const { value } = await everyPage(key, "/contactFolders?$top=100&$select=id,displayName");
  return [{ id: "contacts", name: "Contacts", count: null, primary: true }, ...value.map((folder) => ({ id: folder.id, name: folder.displayName || "", count: null, primary: false }))];
}

/**
 * One page of what changed in an address book (the contacts layer, D-249), as Google's `contactChanges` answers: Graph's
 * contacts delta for the main Contacts or a folder, `@odata.nextLink` the next page, `@odata.deltaLink` the position to
 * ask from next time, `@removed` a contact gone, 410 `expired`. A page or sync token that isn't this book's own delta
 * address (isDeltaOf) answers `expired` too, before anything is asked, so the book is read afresh (2026-12-06).
 */
export async function contactChanges(key, { bookId = "contacts", syncToken = "", pageToken = "", pageSize = 100 }) {
  const size = Math.min(Math.max(Number(pageSize) || 100, 1), 999);
  const start = bookId === "contacts" ? "/contacts/delta" : `/contactFolders/${encodeURIComponent(bookId)}/contacts/delta`;
  const expired = { expired: true, contacts: [], nextPageToken: "", syncToken: "" };
  const place = bookId === "contacts"
    ? { collection: "contacts", id: null, tail: "delta" }
    : { collection: "contactFolders", id: String(bookId), tail: "contacts/delta" };
  const token = pageToken || syncToken;
  if (token && !isDeltaOf(token, place)) return expired;
  let answer;
  try {
    answer = await call(key, token || start, { headers: { prefer: `odata.maxpagesize=${size}` } });
  } catch (error) {
    if (error?.status === 410) return expired;
    throw error;
  }
  return { expired: false, contacts: (answer.value || []).map(syncedContact), nextPageToken: answer["@odata.nextLink"] || "", syncToken: answer["@odata.nextLink"] ? "" : answer["@odata.deltaLink"] || "" };
}

/** Where a contact's first phone is kept: its mobile, else its first business phone, else its first home phone. */
function phoneSlot(contact) {
  if (contact.mobilePhone || !(contact.businessPhones || []).length) return contact.mobilePhone || !(contact.homePhones || []).length ? "mobilePhone" : "homePhones";
  return "businessPhones";
}
/** Which of a contact's addresses is its first: business, else home, else other (syncedContact's order). */
const addressSlot = (contact) => ["businessAddress", "homeAddress", "otherAddress"].find((slot) => addressLine(contact[slot])) || "businessAddress";

/**
 * An Outlook contact's changes for the contacts layer (D-249, D-253): only the first email, phone and address are the
 * layer's, so the rest the person keeps in Outlook stays; `changes` names only what changed.
 */
function changedContact(contact, changes) {
  const has = (key) => Object.hasOwn(changes, key);
  const next = {};
  if (has("name")) next.displayName = changes.name || "";
  if (has("firstName")) next.givenName = changes.firstName || "";
  if (has("lastName")) next.surname = changes.lastName || "";
  if (has("email")) {
    const emails = contact.emailAddresses || [];
    next.emailAddresses = changes.email ? [{ ...(emails[0] || {}), address: changes.email }, ...emails.slice(1)] : emails.slice(1);
  }
  if (has("phone")) {
    const slot = phoneSlot(contact);
    if (slot === "mobilePhone") next.mobilePhone = changes.phone || null;
    else next[slot] = changes.phone ? [changes.phone, ...(contact[slot] || []).slice(1)] : (contact[slot] || []).slice(1);
  }
  if (has("organisation")) next.companyName = changes.organisation || "";
  if (has("role")) next.jobTitle = changes.role || "";
  if (has("address")) next[addressSlot(contact)] = changes.address ? { street: changes.address } : {};
  if (has("birthday")) next.birthday = changes.birthday ? `${changes.birthday}T11:59:00Z` : null;
  return next;
}

/** A contact changed in Outlook (the contacts layer's write-through, D-253): read, its fields changed, written back. */
export async function updateContact(key, { contactId, changes = {} }) {
  const contact = await call(key, `/contacts/${encodeURIComponent(contactId)}`);
  const saved = await call(key, `/contacts/${encodeURIComponent(contactId)}`, { method: "PATCH", body: JSON.stringify(changedContact(contact, changes)) });
  return syncedContact(saved);
}

/** A new contact in Outlook, in its main Contacts or one of its folders. */
export async function createContact(key, { bookId = "contacts", changes = {} }) {
  const where = bookId === "contacts" ? "/contacts" : `/contactFolders/${encodeURIComponent(bookId)}/contacts`;
  return syncedContact(await call(key, where, { method: "POST", body: JSON.stringify(changedContact({}, changes)) }));
}

/** A contact deleted in Outlook. */
export async function deleteContact(key, { contactId }) {
  await call(key, `/contacts/${encodeURIComponent(contactId)}`, { method: "DELETE" });
  return { id: contactId, removed: true };
}

/** People in the person's Outlook contacts whose name starts with the words given. */
export async function findContacts(key, name) {
  const term = String(name).replace(/'/gu, "''");
  const filter = ["displayName", "givenName", "surname"].map((field) => `startswith(${field},'${term}')`).join(" or ");
  const { value = [] } = await call(
    key,
    `/contacts?$top=10&$select=displayName,emailAddresses,mobilePhone,businessPhones,homePhones&$filter=${encodeURIComponent(filter)}`
  );
  return value.map((person) => ({
    name: person.displayName || "",
    emails: (person.emailAddresses || []).map((entry) => entry.address),
    phones: [person.mobilePhone, ...(person.businessPhones || []), ...(person.homePhones || [])].filter(Boolean)
  }));
}

/**
 * A copy of one of the bot's files in the person's OneDrive, in a Mercbot folder (or another
 * folder, "" for the top level).
 */
export async function saveFile(key, { name, data, folder = "Mercbot" }) {
  const where = folder ? `${encodeURIComponent(folder)}/${encodeURIComponent(name)}` : encodeURIComponent(name);
  const session = await call(key, `/drive/root:/${where}:/createUploadSession`, {
    method: "POST",
    body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "rename" } })
  });
  // The upload address carries its own permission, so it takes no key; it's still a request to OneDrive, in its pace. An
  // upload with no answer, or Microsoft's own trouble, may have kept the file all the same (unanswered, troubleAt).
  const response = await key.fetch(session.uploadUrl, {
    method: "PUT",
    headers: { "content-length": String(data.length), "content-range": `bytes 0-${data.length - 1}/${data.length}` },
    body: data,
    signal: AbortSignal.timeout(120000)
  }).catch((error) => {
    throw unanswered(error, "Microsoft", { change: true });
  });
  const file = await response.json().catch(() => ({}));
  if (response.status >= 500) throw troubleAt("Microsoft", response.status, true);
  if (!response.ok) throw new ConnectedAppError(file.error?.message || "OneDrive didn't take the file just now. Try again in a few minutes.");
  return { id: file.id, name: file.name, link: file.webUrl, modified: file.lastModifiedDateTime };
}

/**
 * Files in the person's own OneDrive: the newest few, and moving one to the
 * recycle bin, which keeps it for 30 days.
 */
const kindOf = (file) => {
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  return (
    {
      docx: "a Word document",
      doc: "a Word document",
      xlsx: "an Excel spreadsheet",
      pptx: "a PowerPoint presentation",
      pdf: "a PDF",
      mp4: "a video",
      jpg: "a picture",
      jpeg: "a picture",
      png: "a picture"
    }[ext] || ""
  );
};

export async function recentFiles(key, limit = 5) {
  const found = await call(key, "/drive/recent").catch(unlessBusy(null));
  const items = found?.value?.length
    ? found.value.map((item) =>
      item.remoteItem
        ? { ...item.remoteItem, lastModifiedDateTime: item.lastModifiedDateTime || item.remoteItem.lastModifiedDateTime }
        : item)
    : (await call(key, "/drive/root/children?$top=200")).value || [];
  return items
    .filter((item) => !item.folder)
    .sort((a, b) => String(b.lastModifiedDateTime).localeCompare(String(a.lastModifiedDateTime)))
    .slice(0, limit)
    .map((item) => ({ id: item.id, name: item.name, kind: kindOf(item), modified: item.lastModifiedDateTime, link: item.webUrl }));
}

export async function binFile(key, id) {
  const item = await call(key, `/drive/items/${encodeURIComponent(id)}?$select=name`);
  await call(key, `/drive/items/${encodeURIComponent(id)}`, { method: "DELETE" });
  return { name: item.name, keptDays: 30 };
}

// The rest of the person's OneDrive (D-42), as the Google Drive calls do it. OneDrive
// has no comments through Graph for personal accounts, so those say so.
const ITEM = (id) => `/drive/items/${encodeURIComponent(id)}`;
const toItem = (item) => ({
  id: item.id,
  name: item.name,
  kind: item.folder ? "a folder" : kindOf(item),
  modified: item.lastModifiedDateTime,
  link: item.webUrl,
  ...(item.size !== undefined && !item.folder ? { size: item.size } : {})
});

export async function searchFiles(key, words, limit = 15) {
  const { value = [] } = await call(key, `/drive/root/search(q='${encodeURIComponent(String(words).replace(/'/gu, "''"))}')?$top=${limit}`);
  return value.map(toItem);
}

/**
 * An item's id, as OneDrive writes one: a personal drive's has a "!" ("D4648F06C91D9D3D!54927"), a work drive's is 34
 * characters; either way capitals and digits, and at least 20 of them or a "!", so a folder named "2026" or "TAX" is a
 * name.
 */
const isItemId = (value) => /^[A-Z0-9!]+$/u.test(value) && (value.includes("!") || value.length >= 20);

/** A folder by its id, its path from the top ("Projects/2026") or "" for the top. */
const folderPath = (folder) =>
  !folder || /^(root|top)$/iu.test(folder)
    ? "/drive/root"
    : isItemId(folder)
      ? ITEM(folder)
      : `/drive/root:/${folder.split("/").map(encodeURIComponent).join("/")}:`;

/** A folder's first `limit` files. */
export async function listFolder(key, folder = "", limit = 50) {
  const { value = [] } = await call(key, `${folderPath(folder)}/children?$top=${Number(limit)}`);
  return value.map(toItem);
}

export async function fileDetails(key, id) {
  const [item, { value: permissions = [] }] = await Promise.all([
    call(key, ITEM(id)),
    call(key, `${ITEM(id)}/permissions`).catch(unlessBusy({}))
  ]);
  return {
    ...toItem(item),
    created: item.createdDateTime,
    description: item.description || undefined,
    owners: [item.createdBy?.user?.displayName].filter(Boolean),
    sharedWith: permissions
      .filter((permission) => !permission.roles?.includes("owner"))
      .map((permission) => ({
        who:
          permission.grantedToV2?.user?.email ||
          permission.grantedToV2?.user?.displayName ||
          (permission.link ? `anyone with the ${permission.link.scope} link` : "someone"),
        role: permission.roles?.join(", ")
      }))
  };
}

/** What a read of a file's text takes at most: its first 60,000 characters, 4 bytes each at most in UTF-8. */
const TEXT_CHARS = 60000;

/**
 * A file's bytes as they arrive, never more than `max` (connectedApps.js cappedBody, 50 MB unless said): past it
 * refused, or with `cut` the bytes so far. So a file of any size never fills the server's memory.
 * @param {{ max?: number, cut?: boolean }} [limit]
 */
async function itemBytes(key, url, limit = {}) {
  const noAnswer = (error) => {
    throw unanswered(error, "Microsoft");
  };
  const response = await key.fetch(graphUrl(url), { headers: { authorization: `Bearer ${key.token}` }, signal: AbortSignal.timeout(120000) })
    .catch(noAnswer);
  if (!response.ok) await call(key, url);
  return (await cappedBody(response, limit).catch(noAnswer)).data;
}

export async function readFileText(key, id) {
  const item = await call(key, ITEM(id));
  if (item.folder) throw new ConnectedAppError(`${item.name} is a folder.`);
  if (!/\.(txt|md|csv|json|xml|html?|log)$/iu.test(item.name)) {
    throw new ConnectedAppError(`${item.name} isn't a text file; download it and read your copy with read_file.`);
  }
  const text = await itemBytes(key, `${ITEM(id)}/content`, { max: TEXT_CHARS * 4, cut: true });
  return { name: item.name, text: text.toString("utf8").slice(0, TEXT_CHARS) };
}

/** A file's bytes to keep, as it is or converted to PDF (the one format OneDrive converts to). */
export async function downloadFile(key, id, format = "") {
  const item = await call(key, ITEM(id));
  if (item.folder) throw new ConnectedAppError(`${item.name} is a folder.`);
  if (format && format !== "pdf" && !item.name.toLowerCase().endsWith(`.${format.toLowerCase()}`)) {
    throw new ConnectedAppError("OneDrive converts files only to PDF.");
  }
  if (format === "pdf" && !item.name.toLowerCase().endsWith(".pdf")) {
    return { name: `${item.name.replace(/\.[a-z0-9]{1,5}$/iu, "")}.pdf`, data: await itemBytes(key, `${ITEM(id)}/content?format=pdf`) };
  }
  return { name: item.name, data: await itemBytes(key, `${ITEM(id)}/content`) };
}

export async function shareFile(key, id, { email, role = "view", notify = true }) {
  await call(key, `${ITEM(id)}/invite`, {
    method: "POST",
    body: JSON.stringify({
      recipients: [{ email }],
      roles: [role === "edit" ? "write" : "read"],
      requireSignIn: true,
      sendInvitation: Boolean(notify)
    })
  });
  return fileDetails(key, id);
}

export async function createFolder(key, { name, folder = "" }) {
  const made = await call(key, `${folderPath(folder)}/children`, {
    method: "POST",
    body: JSON.stringify({ name, folder: {}, "@microsoft.graph.conflictBehavior": "rename" })
  });
  return toItem(made);
}

export async function createFile(key, { name, text, folder = "" }) {
  const parent = folderPath(folder);
  const where =
    parent === "/drive/root"
      ? `/drive/root:/${encodeURIComponent(name)}:`
      : parent.endsWith(":")
        ? `${parent.slice(0, -1)}/${encodeURIComponent(name)}:`
        : `${parent}:/${encodeURIComponent(name)}:`;
  const made = await call(key, `${where}/content?@microsoft.graph.conflictBehavior=rename`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: text
  });
  return toItem(made);
}

export async function updateFile(key, id, { text, description }) {
  if (description !== undefined) await call(key, ITEM(id), { method: "PATCH", body: JSON.stringify({ description }) });
  if (text !== undefined) {
    const item = await call(key, ITEM(id));
    if (!/\.(txt|md|csv|json|xml|html?)$/iu.test(item.name)) {
      throw new ConnectedAppError("Only text files can have their contents replaced with text; a Word or Excel file needs its own app.");
    }
    await call(key, `${ITEM(id)}/content`, { method: "PUT", headers: { "content-type": "text/plain" }, body: text });
  }
  return fileDetails(key, id);
}

/** Moving into a folder, renaming, or both. A move says its folder's name (`folder`, "" for the top of the drive). */
export async function moveFile(key, id, { folder, name }) {
  const parent = folder !== undefined ? await call(key, folderPath(folder)) : null;
  const moved = await call(key, ITEM(id), {
    method: "PATCH",
    body: JSON.stringify({ ...(parent ? { parentReference: { id: parent.id } } : {}), ...(name ? { name } : {}) })
  });
  return { ...toItem(moved), ...(parent ? { folder: parent.root ? "" : parent.name } : {}) };
}

/** OneDrive copies in the background; the copy appears a moment later. */
export async function copyFile(key, id, { name, folder }) {
  // The folder it goes in and the file itself are read together: neither needs the other.
  const [parent, item] = await Promise.all([folder !== undefined ? call(key, folderPath(folder)) : null, call(key, ITEM(id))]);
  const copyName = name || `Copy of ${item.name}`;
  await call(key, `${ITEM(id)}/copy?@microsoft.graph.conflictBehavior=rename`, {
    method: "POST",
    body: JSON.stringify({
      name: copyName,
      ...(parent ? { parentReference: { driveId: parent.parentReference?.driveId, id: parent.id } } : {})
    })
  });
  return {
    name: copyName,
    kind: kindOf(item),
    note: "OneDrive makes the copy in the background; it appears in a moment."
  };
}

export async function listComments() {
  throw new ConnectedAppError("OneDrive's comments can't be reached through Mercbot; this is for Google Drive. Say so in a line.");
}

export async function addComment() {
  return listComments();
}
