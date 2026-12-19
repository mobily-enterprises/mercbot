// Bots using the person's connected Google accounts (D-31): Calendar and Gmail, through Google's
// own APIs with an hourly key from Connect apps. The key comes from this copy's own sign-in or
// the hub's bridge; either way the calls go straight from this server to Google.

import { ConnectedAppError, batchDone, hasDotSegment, htmlWords, oneLineHeaders, unlessBusy, zoned } from "./connectedApps.js";
import { BATCH_MOST, batchCalls, batchGet, call } from "./googleApi.js";

const CALENDAR = "https://www.googleapis.com/calendar/v3";
/** Gmail's calls, by their path (a batch names them so) and as an address. */
const GMAIL_PATH = "/gmail/v1/users/me";
const GMAIL = `https://gmail.googleapis.com${GMAIL_PATH}`;

/** Whether a calendar's zone is UTC under one of its names: a calendar left on it hasn't really been given a zone. */
export const onUtc = (zone) => /^(Etc\/)?(UTC|GMT|Zulu)$/iu.test(String(zone));

/**
 * The account's own time zone, set in Google Calendar: its times are read and booked in it, so
 * "at 1" is 1 pm where the person's calendar says they are.
 * A calendar left on UTC (onUtc) hasn't really been given a zone: the person's own is used and named
 * instead, so times are never shown in UTC.
 */
const calendarZone = (calendars, fallback) => {
  const zone = calendars.find((calendar) => calendar.primary)?.timeZone;
  return !zone || onUtc(zone) ? fallback : zone;
};

/** One event as the tools see it, with what's needed to change, remove or answer it. */
const toEvent = (calendar, event) => ({
  id: event.id,
  calendarId: calendar.id,
  calendar: calendar.summaryOverride || calendar.summary,
  title: event.summary || "(no title)",
  start: event.start?.dateTime || event.start?.date,
  end: event.end?.dateTime || event.end?.date,
  location: event.location || undefined,
  attendees: event.attendees?.filter((person) => !person.self).map((person) => person.email),
  organiser: event.organizer?.self ? "the person" : event.organizer?.email,
  myAnswer: event.attendees?.find((person) => person.self)?.responseStatus,
  ...(event.start?.date ? { allDay: true } : {}),
  // A holiday or an event marked free doesn't take up the person's time.
  ...(event.transparency === "transparent" ? { blocksTime: false } : {}),
  // One occurrence of a repeating event names the series, for its other occurrences (D-42).
  ...(event.recurringEventId ? { repeats: event.recurringEventId } : {})
});

/** Whether an event has a start: a bot's reads take only those. */
const hasStart = (event) => Boolean(event.start?.dateTime || event.start?.date);
/**
 * Whether an event can be placed on a day: one that isn't cancelled and has no start (a provider can send one) is left
 * out of every read, never handed on to fail a calendar's sync or a bot's read (a bot's reads take only those with one).
 */
const placeable = (event) => event.status === "cancelled" || hasStart(event);

/** What a change left on the calendar, for the bot's report: times, zone, link and who's invited. */
const booked = (event) => ({
  // Its id and version, which an app keeping the calendar in sync keeps, so the change coming back is left alone (D-215).
  id: event.id,
  ...(event.etag ? { etag: event.etag } : {}),
  title: event.summary,
  start: event.start?.dateTime || event.start?.date,
  end: event.end?.dateTime || event.end?.date,
  timeZone: event.start?.timeZone,
  link: event.htmlLink,
  guests: (event.attendees || []).filter((person) => !person.self).map((person) => ({ email: person.email, answer: person.responseStatus }))
});

/** How many pages of a calendar's events one read follows (250 each): 2,500 events, beyond which it says so. */
const EVENT_PAGES = 10;

/**
 * Every page of a list at `url` (Google's `pageToken`), up to EVENT_PAGES: its items, and `more` when pages were left.
 * @param {(url: string) => Promise<{ items?: object[], nextPageToken?: string }>} read
 */
async function allPages(read, url) {
  const items = [];
  let token = "";
  for (let page = 0; page < EVENT_PAGES; page += 1) {
    const answer = await read(token ? `${url}&pageToken=${encodeURIComponent(token)}` : url);
    items.push(...(answer.items || []));
    token = answer.nextPageToken || "";
    if (!token) return { items, more: false };
  }
  return { items, more: true };
}

/**
 * The calendars the person sees (at least as a reader with `readable`), every page of the list (250 each, up to
 * EVENT_PAGES): its items, and `more` when pages were left.
 */
const calendarList = (key, { readable = false } = {}) =>
  allPages((page) => call(key, page), `${CALENDAR}/users/me/calendarList?${readable ? "minAccessRole=reader&" : ""}maxResults=250`);

/**
 * Events on every calendar the person sees, between two local times in the account's time zone, every page of each;
 * `incomplete` when a calendar had more than one read takes (EVENT_PAGES), so nobody calls its later days free. With
 * `q`, only those Google finds with the words (in their title, description, place or people): `searched` says so.
 */
export async function calendarEvents(key, { from, to, timeZone, q = "" }) {
  const { items: calendars, more: moreCalendars } = await calendarList(key, { readable: true });
  const zone = calendarZone(calendars, timeZone);
  const query = new URLSearchParams({
    timeMin: zoned(from, zone),
    timeMax: zoned(to, zone),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    timeZone: zone,
    ...(q ? { q } : {})
  });
  const lists = await Promise.all(calendars.filter((calendar) => calendar.selected !== false).map(async (calendar) => {
    const url = `${CALENDAR}/calendars/${encodeURIComponent(calendar.id)}/events?${query}`;
    // A calendar that can't be read is named, never left out quietly (calendarIncomplete).
    const unreadable = { items: [], more: false, unread: true };
    const { items, more, unread } = await allPages((page) => call(key, page), url).catch(unlessBusy(unreadable));
    const name = calendar.summaryOverride || calendar.summary || calendar.id;
    return { events: items.filter(hasStart).map((event) => toEvent(calendar, event)), more, unread: unread ? name : null };
  }));
  const events = lists.flatMap((list) => list.events).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  // A person with more calendars than a read lists: the ones left out are unseen, so the read isn't whole.
  const incomplete = calendarIncomplete([...lists, { more: moreCalendars, unread: null }]);
  return { timeZone: zone, events, ...(q ? { searched: true } : {}), ...incomplete };
}

/**
 * What a read of several calendars adds when it isn't whole: `incomplete` when one had more than a read takes or
 * couldn't be read, and the ones that couldn't (`unreadCalendars`), so nobody calls a time free for a calendar unseen.
 * @param {Array<{ more: boolean, unread: string | null }>} lists
 */
export const calendarIncomplete = (lists) => {
  const unreadCalendars = lists.map((list) => list.unread).filter(Boolean);
  return {
    ...(lists.some((list) => list.more) || unreadCalendars.length ? { incomplete: true } : {}),
    ...(unreadCalendars.length ? { unreadCalendars } : {})
  };
};

const eventUrl = (calendarId, eventId) =>
  `${CALENDAR}/calendars/${encodeURIComponent(calendarId || "primary")}/events/${encodeURIComponent(eventId)}`;

/** The calendars the person sees, with whose they are and what they may do in them (D-42). */
export async function listCalendars(key) {
  const { items } = await calendarList(key);
  return items.map((calendar) => ({
    id: calendar.id,
    name: calendar.summaryOverride || calendar.summary,
    ...(calendar.primary ? { primary: true } : {}),
    timeZone: calendar.timeZone,
    access: calendar.accessRole,
    ...(calendar.backgroundColor ? { colour: calendar.backgroundColor } : {}),
    ...(calendar.selected === false ? { hidden: true } : {})
  }));
}

/**
 * The occurrences of a repeating event between two local times, in the calendar's zone: every page (250 each, up to
 * EVENT_PAGES), `incomplete` when there were more, as a calendar's read says.
 */
export async function eventOccurrences(key, { calendarId = "primary", eventId, from, to, timeZone }) {
  const { items: calendars } = await calendarList(key, { readable: true });
  const zone = calendarZone(calendars, timeZone);
  const query = new URLSearchParams({ timeMin: zoned(from, zone), timeMax: zoned(to, zone), maxResults: "250", timeZone: zone });
  const { items, more } = await allPages((page) => call(key, page), `${eventUrl(calendarId, eventId)}/instances?${query}`);
  const events = items.filter(hasStart).map((event) => toEvent({ id: calendarId }, event));
  return { timeZone: zone, events, ...(more ? { incomplete: true } : {}) };
}

export async function getCalendarEvent(key, { calendarId = "primary", eventId }) {
  return toEvent({ id: calendarId }, await call(key, eventUrl(calendarId, eventId)));
}

/** A new event on the person's main calendar; anyone invited gets Google's invitation. */
export async function addCalendarEvent(key, { calendarId = "primary", title, start, end, timeZone, location, description, attendees = [] }) {
  const calendar = await call(key, `${CALENDAR}/users/me/calendarList/${encodeURIComponent(calendarId)}`).catch(unlessBusy({}));
  const zone = calendar.timeZone || timeZone;
  const body = {
    summary: title,
    start: { dateTime: zoned(start, zone), timeZone: zone },
    end: { dateTime: zoned(end, zone), timeZone: zone },
    ...(location ? { location } : {}),
    ...(description ? { description } : {}),
    ...(attendees.length ? { attendees: attendees.map((email) => ({ email })) } : {})
  };
  const event = await call(key, `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=${attendees.length ? "all" : "none"}`, {
    method: "POST",
    body: JSON.stringify(body)
  });
  return booked(event);
}

/** Moving or retitling an event, or inviting more people to it; guests hear of the change. */
export async function changeCalendarEvent(
  key,
  { calendarId = "primary", eventId, title, start, end, location, description, attendees = [], timeZone }
) {
  const current = await call(key, eventUrl(calendarId, eventId));
  const zone = current.start?.timeZone || timeZone;
  const guests = [
    ...(current.attendees || []),
    ...attendees.filter((email) => !current.attendees?.some((person) => person.email === email)).map((email) => ({ email }))
  ];
  const body = {
    ...(title ? { summary: title } : {}),
    ...(start ? { start: { dateTime: zoned(start, zone), timeZone: zone } } : {}),
    ...(end ? { end: { dateTime: zoned(end, zone), timeZone: zone } } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(attendees.length ? { attendees: guests } : {})
  };
  const event = await call(key, `${eventUrl(calendarId, eventId)}?sendUpdates=${guests.length ? "all" : "none"}`, {
    method: "PATCH",
    body: JSON.stringify(body)
  });
  return booked(event);
}

/** Removing an event; for one with guests, Google tells them it's cancelled. */
export async function deleteCalendarEvent(key, { calendarId = "primary", eventId, guests = 0 }) {
  await call(key, `${eventUrl(calendarId, eventId)}?sendUpdates=${guests ? "all" : "none"}`, { method: "DELETE" });
}

// Yes, no or maybe to an invitation; the organiser is told.
const GOOGLE_ANSWERS = { accept: "accepted", decline: "declined", maybe: "tentative" };
export async function answerInvitation(key, { calendarId = "primary", eventId, answer }) {
  const current = await call(key, eventUrl(calendarId, eventId));
  if (!current.attendees?.some((person) => person.self)) {
    throw new ConnectedAppError("That event isn't an invitation to this account, so there's nothing to answer.");
  }
  const attendees = current.attendees.map((person) => (person.self ? { ...person, responseStatus: GOOGLE_ANSWERS[answer] } : person));
  await call(key, `${eventUrl(calendarId, eventId)}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify({ attendees }) });
}

const header = (message, name) => message.payload?.headers?.find((entry) => entry.name.toLowerCase() === name.toLowerCase())?.value || "";

/**
 * The messages (or drafts) a list named, each read with the metadata headers given, in one batch request (batchGet),
 * never a request for each; any one Gmail refused is thrown, as its own read would have been.
 * @param {object} key
 * @param {string} kind "messages" or "drafts"
 * @param {string[]} ids
 * @param {string[]} headers
 */
async function metadataOf(key, kind, ids, headers = []) {
  const asked = headers.map((name) => `&metadataHeaders=${name}`).join("");
  const read = await batchGet(key, ids.map((id) => `${GMAIL_PATH}/${kind}/${encodeURIComponent(id)}?format=metadata${asked}`));
  return read.map((answer) => {
    if (answer instanceof ConnectedAppError) throw answer;
    return answer;
  });
}

/** Gmail's own search syntax (from:, subject:, newer_than:2d, is:unread…), newest first. */
export async function searchEmail(key, query) {
  const { messages = [] } = await call(key, `${GMAIL}/messages?${new URLSearchParams({ q: query || "in:inbox", maxResults: "10" })}`);
  const read = await metadataOf(key, "messages", messages.map(({ id }) => id), ["From", "Subject", "Date"]);
  return read.map((message, index) => {
    const { id } = messages[index];
    return {
      id,
      from: header(message, "From"),
      subject: header(message, "Subject"),
      date: header(message, "Date"),
      // Gmail leaves it out for an email with no text: empty, never "undefined" in what the bot reads.
      snippet: message.snippet || "",
      unread: message.labelIds?.includes("UNREAD"),
      // A search reaches archived mail too: whether it's still in the inbox, so archived mail isn't archived again.
      inInbox: Boolean(message.labelIds?.includes("INBOX"))
    };
  });
}

/**
 * The ids of the newest `most` messages Gmail's search words match, for sorting them all by the words (organise_email's
 * query): one list request, ids only (Gmail's list costs a quarter of one message's read), never a read of each, and
 * whether more match (`more`). `most` is at most 500, Gmail's own page.
 */
export async function emailIds(key, query, most) {
  const { messages = [], nextPageToken } = await call(key, `${GMAIL}/messages?${new URLSearchParams({ q: query, maxResults: String(most) })}`);
  return { ids: messages.map(({ id }) => id), more: Boolean(nextPageToken) };
}

/**
 * The most emails one sort by search words takes in Gmail, where it's fewer than organise_email's own: the bin (and its
 * undo) is a trash call for each email, BATCH_MOST a batch request, and each call a turn of the Request pace (D-96), so
 * a second batch can be further off than a request waits and be refused after the first went. One batch goes whole or
 * not at all, and the bot sorts again for the rest.
 * @param {string} action
 */
export const sortMost = (action) => (action === "bin" ? BATCH_MOST : null);

/**
 * Gmail's search words for the emails a sort by search words would leave as they are, taken out so its undo changes
 * back only what it changed: starring takes what isn't starred yet, labelling what hasn't the label yet. (Archiving,
 * moving and marking read are narrowed for every provider in mailTools.js; Gmail's list already leaves the bin and spam
 * out.)
 * @param {string} action
 * @param {string} [label]
 */
export function unsortedWords(action, label) {
  if (action === "star") return "-is:starred";
  // A label's name as Gmail's words take it: quoted only when it has a space or bracket, so a card reads it plainly.
  const name = String(label || "").replace(/"/gu, "");
  if (action === "label") return /[\s()]/u.test(name) ? `-label:"${name}"` : `-label:${name}`;
  return "";
}

/**
 * The mail that arrived since `since` (a Date), newest first, up to 10: each one's id, sender,
 * subject and when it came. For a sign-in code the site has just sent.
 */
export async function recentEmails(key, since) {
  const after = Math.floor(since.getTime() / 1000);
  const { messages = [] } = await call(key, `${GMAIL}/messages?${new URLSearchParams({ q: `after:${after}`, maxResults: "10" })}`);
  const read = await metadataOf(key, "messages", messages.map(({ id }) => id), ["From", "Subject"]);
  const found = read.map((message, index) => ({
    id: messages[index].id,
    from: header(message, "From"),
    subject: header(message, "Subject"),
    date: new Date(Number(message.internalDate)).toISOString()
  }));
  return found.filter((message) => new Date(message.date) >= since).sort((a, b) => b.date.localeCompare(a.date));
}

/** The messages a mail read hands at most, and when it isn't told. */
const ARRIVED_MOST = 50;
const ARRIVED_PAGE = 25;

/**
 * What arrived in a mailbox since `position` (the mail interface, D-256): a label, the inbox unless named, read from
 * Gmail's history of messages added, oldest first, the messages' summaries read together in one batch (batchGet), never
 * a request for each; at most `pageSize` history entries a read. No position starts now, with nothing; a position Gmail
 * forgot (404) answers `expired` and starts again now. The position is the history id to ask from next, with the page
 * token after it when a read stopped part way.
 */
export async function mailArrived(key, { mailbox = "INBOX", position = "", pageSize = ARRIVED_PAGE }) {
  const now = async () => String((await call(key, `${GMAIL}/profile`)).historyId || "");
  if (!position) return { messages: [], position: await now(), more: false };
  const [startHistoryId, pageToken = ""] = String(position).split("|");
  const size = String(Math.min(Math.max(Number(pageSize) || ARRIVED_PAGE, 1), ARRIVED_MOST));
  const query = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", labelId: mailbox, maxResults: size });
  if (pageToken) query.set("pageToken", pageToken);
  let answer;
  try {
    answer = await call(key, `${GMAIL}/history?${query}`);
  } catch (error) {
    if (error?.status === 404) return { messages: [], position: await now(), more: false, expired: true };
    throw error;
  }
  const added = (answer.history || []).flatMap((entry) => (entry.messagesAdded || []).map((item) => item.message))
    .filter((message) => message?.id && (message.labelIds || []).includes(mailbox));
  const ids = [...new Set(added.map((message) => message.id))];
  const headers = ["From", "To", "Subject", "Date"].map((name) => `metadataHeaders=${name}`).join("&");
  const read = await batchGet(key, ids.map((id) => `${GMAIL_PATH}/messages/${encodeURIComponent(id)}?format=metadata&${headers}`));
  const messages = read.map((message, index) => arrivedMessage(ids[index], message)).filter(Boolean);
  return answer.nextPageToken
    ? { messages, position: `${startHistoryId}|${answer.nextPageToken}`, more: true }
    : { messages, position: String(answer.historyId || startHistoryId), more: false };
}

/**
 * One message as a mail read lists it, from its metadata as the batch answered it; null when it was deleted since it
 * arrived (404), and any other refusal thrown, as a read of it alone would.
 * @param {string} id
 * @param {object | ConnectedAppError} message
 */
function arrivedMessage(id, message) {
  if (message instanceof ConnectedAppError) {
    if (message.status === 404) return null;
    throw message;
  }
  return {
    id,
    threadId: message.threadId || "",
    from: header(message, "From"),
    to: header(message, "To"),
    subject: header(message, "Subject"),
    received: new Date(Number(message.internalDate)).toISOString(),
    snippet: message.snippet || "",
    unread: Boolean(message.labelIds?.includes("UNREAD"))
  };
}

/** The text of a message part tree: plain text when there is some, otherwise the HTML's words. */
export function bodyText(part) {
  const decode = (data) => Buffer.from(String(data || ""), "base64url").toString("utf8");
  const all = [];
  (function walk(node) {
    if (!node) return;
    if (node.body?.data) all.push({ type: node.mimeType, text: decode(node.body.data) });
    for (const child of node.parts || []) walk(child);
  })(part);
  const plain = all.filter((entry) => entry.type === "text/plain").map((entry) => entry.text).join("\n");
  if (plain.trim()) return plain;
  return htmlWords(all.filter((entry) => entry.type === "text/html").map((entry) => entry.text).join("\n"));
}

export async function readEmail(key, id) {
  const message = await call(key, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
  return {
    id,
    threadId: message.threadId,
    messageId: header(message, "Message-ID") || undefined,
    from: header(message, "From"),
    replyTo: header(message, "Reply-To") || undefined,
    to: header(message, "To"),
    cc: header(message, "Cc") || undefined,
    subject: header(message, "Subject"),
    date: header(message, "Date"),
    text: bodyText(message.payload).slice(0, 40000)
  };
}

/**
 * A plain-text email as Gmail takes it: headers and a base64 body, the whole base64url-encoded; with `attachments`
 * ({ name, type, data }, an app's draft carrying a record's files, D-140), the text and each file as parts of one mail.
 */
function rawEmail({ to = [], cc = [], subject, text, inReplyTo, attachments = [] }) {
  oneLineHeaders({ to, cc, inReplyTo: inReplyTo?.messageId, "file type": attachments.map((file) => file.type || "") });
  const encode = (value) => (/[^\x20-\x7E]/u.test(value) ? `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=` : value);
  const lines = (data) => Buffer.from(data).toString("base64").replace(/.{76}/gu, "$&\r\n");
  const body = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", lines(text || "")];
  const boundary = `mercbot-${Buffer.from(String(Date.now())).toString("hex")}`;
  const parts = attachments.length
    ? [
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        "",
        `--${boundary}`,
        ...body,
        ...attachments.flatMap((file) => [
          `--${boundary}`,
          `Content-Type: ${file.type || "application/octet-stream"}; name="${encode(file.name)}"`,
          `Content-Disposition: attachment; filename="${encode(file.name)}"`,
          "Content-Transfer-Encoding: base64",
          "",
          lines(file.data)
        ]),
        `--${boundary}--`
      ]
    : body;
  const raw = [
    ...(to.length ? [`To: ${to.join(", ")}`] : []),
    ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
    ...(inReplyTo?.messageId ? [`In-Reply-To: ${inReplyTo.messageId}`, `References: ${inReplyTo.messageId}`] : []),
    `Subject: ${encode(subject || "")}`,
    "MIME-Version: 1.0",
    ...parts
  ].join("\r\n");
  return Buffer.from(raw).toString("base64url");
}

/**
 * A plain-text email from the person's own Gmail, as they approved it on the draft card.
 * A reply carries the original's Message-ID and goes into its thread.
 */
export async function sendEmail(key, { to, cc = [], subject, text, inReplyTo }) {
  const sent = await call(key, `${GMAIL}/messages/send`, {
    method: "POST",
    body: JSON.stringify({
      raw: rawEmail({ to, cc, subject, text, inReplyTo }),
      ...(inReplyTo?.threadId ? { threadId: inReplyTo.threadId } : {})
    })
  });
  return { id: sent.id };
}

/**
 * The rest of the mailbox (D-42): who the account is, its labels and filters, whole
 * conversations, drafts saved in Gmail, sorting mail, labels themselves, and forwarding.
 */
export async function mailAccount(key) {
  const [profile, { sendAs = [] }] = await Promise.all([call(key, `${GMAIL}/profile`), call(key, `${GMAIL}/settings/sendAs`)]);
  return {
    address: profile.emailAddress,
    messages: profile.messagesTotal,
    sendAs: sendAs.map((entry) => ({
      address: entry.sendAsEmail,
      name: entry.displayName || undefined,
      ...(entry.isDefault ? { default: true } : {})
    }))
  };
}

export async function mailLabels(key) {
  const { labels = [] } = await call(key, `${GMAIL}/labels`);
  return labels.map((label) => ({ id: label.id, name: label.name, ...(label.type === "system" ? { system: true } : {}) }));
}

export async function mailFilters(key) {
  const [{ filter = [] }, labels] = await Promise.all([call(key, `${GMAIL}/settings/filters`), mailLabels(key)]);
  const named = (ids = []) => ids.map((id) => labels.find((label) => label.id === id)?.name || id);
  return filter.map((entry) => ({
    id: entry.id,
    when: entry.criteria,
    then: {
      ...(entry.action?.addLabelIds ? { addLabels: named(entry.action.addLabelIds) } : {}),
      ...(entry.action?.removeLabelIds ? { removeLabels: named(entry.action.removeLabelIds) } : {}),
      ...(entry.action?.forward ? { forward: entry.action.forward } : {})
    }
  }));
}

/** The conversation a message belongs to, oldest first. */
export async function readThread(key, id) {
  const { threadId } = await call(key, `${GMAIL}/messages/${encodeURIComponent(id)}?format=minimal`);
  const thread = await call(key, `${GMAIL}/threads/${encodeURIComponent(threadId)}?format=full`);
  const messages = (thread.messages || []).map((message) => ({
    id: message.id,
    from: header(message, "From"),
    to: header(message, "To"),
    date: header(message, "Date"),
    text: bodyText(message.payload).slice(0, 8000)
  }));
  return { subject: header(thread.messages?.[0] || {}, "Subject"), messages };
}

const draftOf = (draft) => ({
  id: draft.id,
  to: header(draft.message, "To"),
  cc: header(draft.message, "Cc") || undefined,
  subject: header(draft.message, "Subject"),
  text: bodyText(draft.message?.payload).slice(0, 8000)
});

/** The mailbox's newest `limit` drafts. */
export async function listDrafts(key, limit = 20) {
  const { drafts = [] } = await call(key, `${GMAIL}/drafts?maxResults=${Number(limit)}`);
  const read = await metadataOf(key, "drafts", drafts.map(({ id }) => id));
  return read.map((draft, index) => ({
    id: drafts[index].id,
    to: header(draft.message, "To"),
    subject: header(draft.message, "Subject"),
    snippet: draft.message?.snippet || ""
  }));
}

export async function readDraft(key, id) {
  return draftOf(await call(key, `${GMAIL}/drafts/${encodeURIComponent(id)}?format=full`));
}

export async function createDraft(key, { to = [], cc = [], subject, text, attachments = [] }) {
  const draft = await call(key, `${GMAIL}/drafts`, {
    method: "POST",
    body: JSON.stringify({ message: { raw: rawEmail({ to, cc, subject, text, attachments }) } })
  });
  return { id: draft.id };
}

/** Only what's given changes; the rest is kept from the draft as it is. */
export async function updateDraft(key, id, change) {
  const now = await readDraft(key, id);
  const list = (value) => String(value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
  const next = {
    to: change.to || list(now.to),
    cc: change.cc || list(now.cc),
    subject: change.subject ?? now.subject,
    text: change.text ?? now.text,
    // A draft is written again whole: the files given now go with it (D-140).
    attachments: change.attachments || []
  };
  await call(key, `${GMAIL}/drafts/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify({ id, message: { raw: rawEmail(next) } })
  });
  return { id, subject: next.subject };
}

export async function deleteDraft(key, id) {
  await call(key, `${GMAIL}/drafts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function sendDraft(key, id) {
  const sent = await call(key, `${GMAIL}/drafts/send`, { method: "POST", body: JSON.stringify({ id }) });
  return { id: sent.id };
}

/** A label by its name (or id), as the person calls it. */
async function labelId(key, name) {
  const wanted = String(name || "").trim().toLowerCase();
  const found = (await mailLabels(key)).find((label) => label.id.toLowerCase() === wanted || label.name.toLowerCase() === wanted);
  if (!found) throw new ConnectedAppError(`There's no label called ${name} in this mailbox; mail_account's labels lists them.`);
  return found.id;
}

/** Sorting one message: each action and, with undo, its reverse (out of the bin, not spam, unread…). */
export async function organiseEmail(key, id, args) {
  await organiseEmails(key, [id], args);
  return { id };
}

// Gmail's batchModify changes the labels of up to 1,000 messages a request.
const BATCH_MODIFY = 1000;

/**
 * Sorting several messages as organiseEmail sorts one: their labels changed together, a request for each 1,000 (Gmail's
 * batchModify), the label looked up once; the bin, which Gmail empties and fills one message at a time, every message's
 * trash (or untrash) in one batch request for each 50 (batchCalls). Answers their ids, which sorting doesn't change.
 * @param {import("./connectedApps.js").AppKey} key
 * @param {string[]} ids
 * @param {{ action: string, undo?: boolean, label?: string }} args
 */
export async function organiseEmails(key, ids, { action, undo = false, label }) {
  const modify = async (add, remove) => {
    for (let start = 0; start < ids.length; start += BATCH_MODIFY) {
      const batch = ids.slice(start, start + BATCH_MODIFY);
      await call(key, `${GMAIL}/messages/batchModify`, { method: "POST", body: JSON.stringify({ ids: batch, addLabelIds: add, removeLabelIds: remove }) });
    }
  };
  const swap = (on, off) => (undo ? modify(off, on) : modify(on, off));
  if (action === "bin") {
    // Some binned and some refused says how many were done (batchDone).
    batchDone(await batchCalls(key, ids.map((id) => ({ method: "POST", path: `${GMAIL_PATH}/messages/${encodeURIComponent(id)}/${undo ? "untrash" : "trash"}` }))), ids);
  } else if (action === "archive") {
    await swap([], ["INBOX"]);
  } else if (action === "spam") {
    await swap(["SPAM"], ["INBOX"]);
  } else if (action === "mark_read") {
    await swap([], ["UNREAD"]);
  } else if (action === "star") {
    await swap(["STARRED"], []);
  } else if (action === "label" || action === "move") {
    const target = await labelId(key, label);
    await swap([target], action === "move" ? ["INBOX"] : []);
  } else {
    throw new ConnectedAppError(`Gmail can't ${action}.`);
  }
  return { ids: [...ids] };
}

export async function createLabel(key, name) {
  const label = await call(key, `${GMAIL}/labels`, {
    method: "POST",
    body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" })
  });
  return { id: label.id, name: label.name };
}

export async function renameLabel(key, name, newName) {
  const id = await labelId(key, name);
  const label = await call(key, `${GMAIL}/labels/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name: newName }) });
  return { id: label.id, name: label.name };
}

/** Deleting a label keeps its messages; they just lose the label. */
export async function deleteLabel(key, name) {
  await call(key, `${GMAIL}/labels/${encodeURIComponent(await labelId(key, name))}`, { method: "DELETE" });
}

/**
 * A forward as plain text: the person's note, then the original's headers and text. Attachments
 * aren't carried over.
 */
export async function forwardEmail(key, id, { to, note = "" }) {
  const original = await readEmail(key, id);
  const text = [
    note,
    "",
    "---------- Forwarded message ----------",
    `From: ${original.from}`,
    `Date: ${original.date}`,
    `Subject: ${original.subject}`,
    `To: ${original.to}`,
    "",
    original.text
  ].join("\n");
  const subject = /^fwd?:/iu.test(original.subject) ? original.subject : `Fwd: ${original.subject}`;
  const sent = await call(key, `${GMAIL}/messages/send`, {
    method: "POST",
    body: JSON.stringify({ raw: rawEmail({ to, subject, text }) })
  });
  return { id: sent.id, subject, attachmentsLeftOut: true };
}

const PEOPLE = "https://people.googleapis.com/v1";
// What a synced contact reads of a person (the contacts layer, D-249).
const PERSON_FIELDS = "names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,memberships,metadata";
const MY_CONTACTS = "contactGroups/myContacts";
/** A Google date ({ year, month, day }) as YYYY-MM-DD, or "" without a year. */
const dayOf = (date) => (date?.year && date.month && date.day ? `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}` : "");
/** A contact no longer in `bookId` (deleted, or out of the group), as an app keeps it gone. */
const goneContact = (id, etag = "") => ({ id, etag, removed: true, name: "", firstName: "", lastName: "", emails: [], phones: [], organisation: "", role: "", address: "", birthday: "" });
/** One Google person as an app keeps a contact in sync (the contacts layer, D-249). */
function syncedPerson(person, bookId) {
  const inBook = bookId === MY_CONTACTS
    || (person.memberships || []).some((entry) => entry.contactGroupMembership?.contactGroupResourceName === bookId);
  if (person.metadata?.deleted || !inBook) return goneContact(person.resourceName, person.etag || "");
  const name = person.names?.[0] || {};
  const organisation = person.organizations?.[0] || {};
  return {
    id: person.resourceName,
    etag: person.etag || "",
    removed: false,
    name: name.displayName || "",
    firstName: name.givenName || "",
    lastName: name.familyName || "",
    emails: (person.emailAddresses || []).map((entry) => entry.value).filter(Boolean),
    phones: (person.phoneNumbers || []).map((entry) => entry.value).filter(Boolean),
    organisation: organisation.name || "",
    role: organisation.title || "",
    address: person.addresses?.[0]?.formattedValue || "",
    birthday: dayOf(person.birthdays?.[0]?.date)
  };
}

/** The person's address books (the contacts layer, D-249): My Contacts and the groups they made, with how many each holds. */
export async function addressBooks(key) {
  // Every page of the person's groups (`nextPageToken`), up to EVENT_PAGES of 1,000.
  const contactGroups = [];
  let token = "";
  for (let page = 0; page < EVENT_PAGES; page += 1) {
    const answer = await call(key, `${PEOPLE}/contactGroups?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
    contactGroups.push(...(answer.contactGroups || []));
    token = answer.nextPageToken || "";
    if (!token) break;
  }
  return contactGroups
    .filter((group) => group.resourceName === MY_CONTACTS || group.groupType === "USER_CONTACT_GROUP")
    .map((group) => ({ id: group.resourceName, name: group.formattedName || group.name || "", count: group.memberCount ?? null, primary: group.resourceName === MY_CONTACTS }));
}

/**
 * One page of what changed in an address book (the contacts layer, D-249), in the calendar layer's shape: from
 * `syncToken`, or with none every contact; `pageToken` carries on. Google syncs a person's contacts as one list, so a
 * contact outside the book (or deleted) comes back `removed` for it. `expired` when Google forgot the token.
 */
export async function contactChanges(key, { bookId = MY_CONTACTS, syncToken = "", pageToken = "", pageSize = 100 }) {
  const query = new URLSearchParams({ personFields: PERSON_FIELDS, pageSize: String(Math.min(Math.max(Number(pageSize) || 100, 1), 1000)), requestSyncToken: "true" });
  if (syncToken) query.set("syncToken", syncToken);
  if (pageToken) query.set("pageToken", pageToken);
  let answer;
  try {
    answer = await call(key, `${PEOPLE}/people/me/connections?${query}`);
  } catch (error) {
    if (error?.status === 410 || /EXPIRED_SYNC_TOKEN|sync token is expired/iu.test(String(error?.message))) return { expired: true, contacts: [], nextPageToken: "", syncToken: "" };
    throw error;
  }
  return { expired: false, contacts: (answer.connections || []).map((person) => syncedPerson(person, bookId)), nextPageToken: answer.nextPageToken || "", syncToken: answer.nextPageToken ? "" : answer.nextSyncToken || "" };
}

/** A day ("2030-03-04") as Google's date, or none. */
const dateOf = (day) => {
  const [year, month, dayOfMonth] = String(day || "").split("-").map(Number);
  return year && month && dayOfMonth ? { year, month, day: dayOfMonth } : null;
};
/** A list's first entry changed to `value` (or put first), the rest kept; empty takes the first away. */
const withFirst = (list = [], value, make) => (value ? [{ ...(list[0] || {}), ...make(value) }, ...list.slice(1)] : list.slice(1));

/**
 * A person with the contacts layer's fields changed (D-249, D-253): only the first email, phone, organisation and address
 * are the layer's, so the rest the person keeps in Google stays; `changes` names only what changed.
 */
function changedPerson(person, changes) {
  const next = {};
  const has = (key) => Object.hasOwn(changes, key);
  if (has("name") || has("firstName") || has("lastName")) {
    const name = person.names?.[0] || {};
    next.names = [{
      ...(has("firstName") ? { givenName: changes.firstName || "" } : { givenName: name.givenName || "" }),
      ...(has("lastName") ? { familyName: changes.lastName || "" } : { familyName: name.familyName || "" }),
      ...(has("name") && !changes.firstName && !changes.lastName ? { unstructuredName: changes.name || "" } : {})
    }];
  }
  if (has("email")) next.emailAddresses = withFirst(person.emailAddresses, changes.email, (value) => ({ value }));
  if (has("phone")) next.phoneNumbers = withFirst(person.phoneNumbers, changes.phone, (value) => ({ value }));
  if (has("organisation") || has("role")) {
    const organisation = person.organizations?.[0] || {};
    next.organizations = [{ ...organisation, name: has("organisation") ? changes.organisation || "" : organisation.name || "", title: has("role") ? changes.role || "" : organisation.title || "" }, ...(person.organizations || []).slice(1)];
  }
  if (has("address")) next.addresses = withFirst(person.addresses, changes.address, (formattedValue) => ({ formattedValue }));
  if (has("birthday")) next.birthdays = dateOf(changes.birthday) ? [{ date: dateOf(changes.birthday) }] : [];
  return next;
}
const UPDATE_FIELDS = { names: "names", emailAddresses: "emailAddresses", phoneNumbers: "phoneNumbers", organizations: "organizations", addresses: "addresses", birthdays: "birthdays" };

/**
 * A contact's address in Google People from its id, "people/<id>" as Google names it: the id one part of the path,
 * encoded, so a "?", "#", ":" or "/" in it can't make the person's key reach another resource or ask another thing
 * (2026-12-06). Anything but a person's id is refused before anything is sent; "." and ".." as `call` refuses them.
 * @param {string} contactId
 */
function personAddress(contactId) {
  const [, id] = /^people\/([^/]+)$/u.exec(String(contactId ?? "")) || [];
  if (!id) throw new ConnectedAppError("That isn't a Google contact's id (people/…): read the address book again for it.");
  if (hasDotSegment(`/${id}`)) throw new ConnectedAppError("An id, name or folder can't be \".\" or \"..\".");
  return `${PEOPLE}/people/${encodeURIComponent(id)}`;
}

/** A contact changed in Google (the contacts layer's write-through, D-253): read, its fields changed, written back. */
export async function updateContact(key, { contactId, bookId = MY_CONTACTS, changes = {} }) {
  const person = await call(key, `${personAddress(contactId)}?personFields=${PERSON_FIELDS}`);
  const next = changedPerson(person, changes);
  const fields = Object.keys(next).map((field) => UPDATE_FIELDS[field]).join(",");
  if (!fields) return syncedPerson(person, bookId);
  const saved = await call(key, `${personAddress(contactId)}:updateContact?updatePersonFields=${fields}&personFields=${PERSON_FIELDS}`, {
    method: "PATCH",
    body: JSON.stringify({ etag: person.etag, ...next })
  });
  return syncedPerson(saved, bookId);
}

/** A new contact in Google, in an address book (My Contacts, or one of the person's groups). */
export async function createContact(key, { bookId = MY_CONTACTS, changes = {} }) {
  const memberships = bookId === MY_CONTACTS ? [] : [{ contactGroupMembership: { contactGroupResourceName: bookId } }];
  const saved = await call(key, `${PEOPLE}/people:createContact?personFields=${PERSON_FIELDS}`, {
    method: "POST",
    body: JSON.stringify({ ...changedPerson({}, changes), ...(memberships.length ? { memberships } : {}) })
  });
  return syncedPerson(saved, bookId);
}

/** A contact deleted in Google. */
export async function deleteContact(key, { contactId }) {
  await call(key, `${personAddress(contactId)}:deleteContact`, { method: "DELETE" });
  return { id: contactId, removed: true };
}

// Google asks for one empty search before searching, to warm its cache: once, not before each search. The warm-up is
// kept per key, which find_contact holds for an account for its whole reply (accountTools.js), so a reply's later searches
// skip it and the next reply warms again. A busy refusal leaves it to the next search; any other failure counts as done,
// as the search works without it.
const warmedUp = new WeakMap();

/** People in the person's Google Contacts whose name or address matches. */
export async function findContacts(key, name) {
  const url = (query) =>
    "https://people.googleapis.com/v1/people:searchContacts?" +
    new URLSearchParams({ query, readMask: "names,emailAddresses,phoneNumbers", pageSize: "10" });
  if (!warmedUp.has(key)) {
    warmedUp.set(key, call(key, url("")).catch(unlessBusy(null)).catch((error) => {
      warmedUp.delete(key);
      throw error;
    }));
  }
  await warmedUp.get(key);
  const { results = [] } = await call(key, url(name));
  return results.map(({ person }) => ({
    name: person.names?.[0]?.displayName || "",
    emails: (person.emailAddresses || []).map((entry) => entry.value),
    phones: (person.phoneNumbers || []).map((entry) => entry.value)
  }));
}

// The person's Drive, with the rest of the Google calls.
export {
  saveFile,
  recentFiles,
  createDocument,
  binFile,
  searchFiles,
  listFolder,
  fileDetails,
  readFileText,
  downloadFile,
  shareFile,
  createFolder,
  createFile,
  updateFile,
  moveFile,
  copyFile,
  listComments,
  addComment
} from "./googleDrive.js";

/** One event as an app keeps it in sync (D-214): its id, version, words, times, and whether it was cancelled. */
const synced = (event) => ({
  id: event.id,
  etag: event.etag || "",
  cancelled: event.status === "cancelled",
  title: event.summary || "",
  start: event.start?.dateTime || event.start?.date || "",
  end: event.end?.dateTime || event.end?.date || "",
  location: event.location || "",
  description: event.description || ""
});

/**
 * One page of what changed in a calendar (D-215, amended): from `syncToken`, or with none its events from 30 days ago on,
 * at most `pageSize` events; `pageToken` carries on from the page before. A page ends either with `nextPageToken` (more
 * to read) or with the `syncToken` to ask from next time, so an app reads a big calendar a share at a time, each answer
 * small. `expired` when Google no longer knows the token (410): the app reads it all again.
 */
export async function calendarChanges(key, { calendarId = "primary", syncToken = "", pageToken = "", pageSize = 50 }) {
  // A read from a sync token is asked as the first was, but for the window Google refuses with one: each occurrence of a
  // repeating event on its own, both times.
  const size = String(Math.min(Math.max(Number(pageSize) || 50, 1), 250));
  const query = new URLSearchParams(syncToken
    ? { syncToken, singleEvents: "true", maxResults: size }
    : { timeMin: new Date(Date.now() - 30 * 86400000).toISOString(), singleEvents: "true", maxResults: size });
  if (pageToken) query.set("pageToken", pageToken);
  let answer;
  try {
    answer = await call(key, `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events?${query}`);
  } catch (error) {
    if (error?.status === 410 || /\b410\b|fullSyncRequired|sync token/iu.test(String(error?.message))) return { expired: true, events: [], nextPageToken: "", syncToken: "" };
    throw error;
  }
  return { expired: false, events: (answer.items || []).filter(placeable).map(synced), nextPageToken: answer.nextPageToken || "", syncToken: answer.nextSyncToken || "" };
}

/**
 * Asks Google to tell `address` when a calendar changes (D-213, D-214): a channel with its own id and token, which
 * Google sends back with each notice, for up to a week. Answers the channel's resource id and when it ends.
 */
export async function watchCalendar(key, { calendarId = "primary", address, channelId, channelToken }) {
  const answer = await call(key, `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events/watch`, {
    method: "POST",
    body: JSON.stringify({ id: channelId, type: "web_hook", address, token: channelToken, params: { ttl: String(7 * 86400) } })
  });
  return { channelId: answer.id, resourceId: answer.resourceId, ends: answer.expiration ? new Date(Number(answer.expiration)).toISOString() : "" };
}

/** Stops a channel watchCalendar opened. */
export async function stopWatching(key, { channelId, resourceId }) {
  await call(key, `${CALENDAR}/channels/stop`, { method: "POST", body: JSON.stringify({ id: channelId, resourceId }) });
  return { stopped: true };
}
