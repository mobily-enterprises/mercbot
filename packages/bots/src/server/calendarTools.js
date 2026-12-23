import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { CALENDARS, zoneName } from "./botActions.js";
import {
  ConnectedAppError, EVENT_WORDS, accountKey, connectedAccounts, connectedKey, connectedKeys, keptByConnector, localTime, markedForBot,
  unlessBusy, NAME_ACCOUNTS, tellApart, whoseAccounts, zoned
} from "./connectedApps.js";
import * as google from "./googleApps.js";
import { inputOnce } from "./toolInputs.js";

// Calendars of one family often show the same shared events, which says nothing about whose each
// account is, so the label check is left to mail.
// The person's times are in the one zone the calendar tools give, named once.
const ONE_ZONE =
  "Times are in the person's own zone, named in sayTimesAs; never ask which time zone they mean, even when their browser or an account says UTC.";
// A local time or date as the calendar tools take it, refused in words before an app is asked (Graph's "Invalid time
// value" otherwise): 2026-10-28, 2026-10-28T09:00 or 2026-10-28T09:00:00.
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/u;
const LOCAL_TIME_WORDS = "a local date or time, e.g. 2026-10-28 or 2026-10-28T09:00";
// An event's start or end, a local time to the minute (2026-10-28T09:00 or 2026-10-28T09:00:00), refused in words before
// a calendar is asked: "next Tuesday 1pm" would otherwise be the server's "Invalid time value".
// A local time, or (from the calendar layer, D-253) a moment with its offset or in UTC, which zoned() keeps as it is.
const LOCAL_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d\d:\d\d)?$/u;
const LOCAL_MINUTE_WORDS = "a local time, e.g. 2026-10-28T09:00";

/** Whether `zone` is a time zone this server knows (an IANA name, e.g. Australia/Perth). */
function knownZone(zone) {
  try {
    return Boolean(zone) && Boolean(new Intl.DateTimeFormat("en", { timeZone: String(zone) }).resolvedOptions().timeZone);
  } catch {
    return false;
  }
}

// calendar_info's actions that need no time zone: the calendars, and the sync calls an app or the calendar layer makes.
const ZONELESS = Object.freeze(["calendars", "changes", "watch", "stop"]);

/** Whether `address` is one of this copy's own webhooks: its origin (`hooksAt`), under /api/hooks/. */
function ownHook(hooksAt, address) {
  try {
    const at = new URL(String(address));
    return Boolean(hooksAt) && at.origin === hooksAt && at.pathname.startsWith("/api/hooks/");
  } catch {
    return false;
  }
}

// A calendar with more events in the window than one read takes (calendarEvents' `incomplete`).
const INCOMPLETE =
  "Some calendar had more events in that stretch than could be read, so the list ends early: say so plainly, never call a time free or say an event isn't there because of it, and offer to look at a shorter stretch.";
// A calendar its app couldn't read just now (calendarEvents' `unreadCalendars`): its events are missing, not too many.
const UNREAD =
  "Some calendars couldn't be read just now (unreadCalendars names them), so the list may be missing their events: name them plainly, never call a time free or say an event isn't there because of them, and offer to look again in a few minutes.";
/** What a read that isn't whole tells the bot: the calendars it couldn't read, else that a calendar had too many. */
const notWhole = (read) => (read.some((entry) => entry.unreadCalendars?.length) ? UNREAD : read.some((entry) => entry.incomplete) ? INCOMPLETE : "");
const SEVERAL_CALENDARS =
  `Start with one line naming each calendar account you checked. ${NAME_ACCOUNTS} Then answer in one section per account, headed with its name, with times as given, naming the zone once in the words of sayTimesAs (e.g. all times Perth time). Say you changed nothing in any of them. Two accounts showing the same shared events is normal; don't question their labels because of it.`;
const NOT_OWN =
  "None of the connected calendars is clearly the person's own, so don't guess. List the calendars you can reach, each by whose it is judging by its address, named in words without the address unless two would otherwise read the same, say you'll add it once you know which, and ask with ask_with_options: one card whose options are only those calendars, each by whose it is, plus connecting another one; no times or time zones in it.";

/**
 * The person's connected calendars (D-42): reading them, and adding, changing, removing
 * and answering events, each change through attempt(), with the fields and failure handling the
 * other connected-account tools use too.
 * @param {object} shared
 * @param {import("./types.js").TurnRepository} shared.turns records.turns
 * @param {import("./types.js").CallOptions} shared.call the turn's call options
 * @param {import("@local/integrations/server/types").Integrations} shared.integrations
 * @param {string} shared.conversationId the chat
 * @param {string} shared.userId the person the turn works for
 * @param {string[]} shared.removed
 * @param {import("./types.js").AppFor} shared.appFor
 * @param {import("./types.js").AttemptAction} shared.attempt
 * @param {import("./types.js").PostLead} shared.postLead
 * @param {import("./types.js").InTime} shared.inTime
 * @param {import("./types.js").ToolFailure} shared.failed
 * @param {import("./types.js").AccountField} shared.account
 * @param {import("zod").ZodType} shared.statusLine
 * @param {import("zod").ZodType} shared.personAsked
 * @param {(toolId: string, apps: object, name: string, wanted: string | undefined, notOwn: string) => Promise<object>} shared.pickOwn
 * @param {() => Promise<string>} shared.ownAddress the person's own sign-in address, lowercase ("" when unknown)
 */
export function buildCalendarTools({
  turns,
  call,
  integrations,
  conversationId,
  userId,
  removed,
  appFor,
  attempt,
  postLead,
  inTime,
  failed,
  account,
  statusLine,
  personAsked,
  pickOwn,
  ownAddress
}) {
  const tools = {};
  const zone = (what) => z.string().min(1).max(64).describe(what);
  // A calendar's and its events' words are anyone's who can put an event in it (an invitation lands by itself; a feed is
  // whoever publishes it): a bot reads them as information only, as it reads mail; an app's script as they are.
  const marked = (app, value) => markedForBot(value, EVENT_WORDS, Boolean(app.script));
  // The person's zone for every calendar: the zone of their own Google calendar's primary calendar, where their events
  // live (the account at their sign-in's address, or one they connected), else of the home's first connected Google
  // calendar, each only when it has a real one; otherwise the one their browser gave (D-42, amended 2026-12-12). Another
  // person's calendar further down never sets it, and no more than those two accounts are read. So Outlook, which
  // reports UTC, shows the same times as Google, and the bot never asks which zone is meant. A busy Google Calendar
  // (D-96) is the answer for the turn's calendar reads, which it would be busy for too.
  let calendarHome;
  const zoneOf = async (entry) => {
    const { key } = await accountKey({ integrations, call }, entry);
    const primary = (await google.listCalendars(key).catch(unlessBusy([]))).find((calendar) => calendar.primary);
    return primary?.timeZone && !google.onUtc(primary.timeZone) ? primary.timeZone : undefined;
  };
  const homeZone = async () => {
    const accounts = await connectedAccounts({ integrations, call }, ["google-calendar"], "calendar");
    const own = await ownAddress();
    const theirs = accounts.find((entry) => entry.mine || (own && String(entry.address || "").toLowerCase() === own));
    for (const entry of new Set([theirs, accounts[0]].filter(Boolean))) {
      const zone = await zoneOf(entry);
      if (zone) return zone;
    }
    return undefined;
  };
  const zoneFor = async (given) => {
    calendarHome ??= homeZone().catch(unlessBusy(undefined));
    const zone = (await calendarHome) || given;
    if (!zone) throw new ConnectedAppError("Give the person's time zone in timezone: its IANA name from the Current state note, e.g. Australia/Perth.");
    if (!knownZone(zone)) {
      throw new ConnectedAppError(`"${zone}" isn't a time zone: give the person's own from the Current state note, as its IANA name, e.g. Australia/Perth.`);
    }
    return zone;
  };
  async function calendarEvents({ acknowledgement, from, to, timezone, account: wanted }) {
    try {
      timezone = await zoneFor(timezone);
      await postLead(acknowledgement, "calendar_events");
      const app = appFor("calendar_events");
      const accounts = await connectedKeys(app, Object.keys(CALENDARS), "calendar", wanted);
      const read = await inTime(
        Promise.all(
          accounts.map(async (entry) => {
            const found = await CALENDARS[entry.pluginId].calendarEvents(entry.key, { from, to, timeZone: timezone });
            return { account: entry.account, ...found, sayTimesAs: zoneName(found.timeZone) };
          })
        ),
        "Reading the calendar"
      );
      const cut = notWhole(read) ? ` ${notWhole(read)}` : "";
      return read.length > 1
        ? { calendars: marked(app, read), howToAnswer: `${SEVERAL_CALENDARS} ${ONE_ZONE}${cut}` }
        : { calendars: marked(app, read), howToAnswer: `${ONE_ZONE}${cut}` };
    } catch (error) {
      return failed(error);
    }
  }
  tools.calendarEvents = createTool(
    Object.freeze({
      id: "calendar_events",
      description:
        "List the events on the home's connected calendars (Google Calendar or Outlook; every calendar in every connected account unless you name one) between two local times, to see their schedule, check for clashes, or find an event to change, remove or answer. Each account's times are in its own time zone, given in the result; events with blocksTime false (holidays, events marked free) don't take up their time.",
      inputSchema: inputOnce("calendar_events", [account, statusLine, personAsked], () => z.object({
        acknowledgement: statusLine,
        from: z.string().min(10).max(25).regex(LOCAL_TIME, LOCAL_TIME_WORDS).describe("Start, local time, e.g. 2026-10-28T00:00"),
        to: z.string().min(10).max(25).regex(LOCAL_TIME, LOCAL_TIME_WORDS).describe("End, local time, e.g. 2026-10-29T00:00"),
        timezone: zone("The person's IANA time zone from the Current state note; a Google calendar uses its own"),
        account: account("One connected account, by its address or label; leave out to use them all")
      })),
      execute: (input, options) => calendarEvents(input, options)
    })
  );
  // The rest of reading calendars (D-42): the calendars themselves, one event, the occurrences of
  // a repeating one, the person's busy and free times, and events found by words. Each action is
  // its own switch in Connect accounts ("calendar_info.availability").
  // And, for an app keeping a Google or Outlook calendar in sync (D-214, D-246): what changed since a sync token, and
  // starting or stopping the notices the provider sends the app's webhook (D-213); none changes the calendar's events.
  // `watch` and `stop` are an app's scripts' alone (built with no chat): a bot never points a calendar's notices at an
  // address of its choosing, nor stops the app's own.
  const scriptsOnly = conversationId === null ? [] : ["watch", "stop"];
  const infoActions = ["calendars", "event", "occurrences", "availability", "search", "changes", "watch", "stop"].filter(
    (name) => !removed.includes(`calendar_info.${name}`) && !scriptsOnly.includes(name)
  );
  if (infoActions.length) {
    async function calendarInfo({ action, acknowledgement, from, to, eventId, calendarId, words, timezone, account: wanted, ...sync }) {
      try {
        // The sync calls and the list of calendars need no zone (the calendar layer names none, an app's script may); a
        // zone given still reads a CalDAV calendar's or a feed's floating times in it (2026-12-06).
        if (!ZONELESS.includes(action)) timezone = await zoneFor(timezone);
        else if (timezone && !knownZone(timezone)) return { error: `"${timezone}" isn't a time zone: give its IANA name, e.g. Australia/Perth.` };
        if (["occurrences", "availability", "search"].includes(action) && (!from || !to)) return { error: "Give from and to." };
        if (["event", "occurrences"].includes(action) && !eventId) return { error: "Give the eventId." };
        if (action === "search" && !words?.trim()) return { error: "Give the words to look for." };
        await postLead(acknowledgement, "calendar_info");
        const app = appFor(`calendar_info.${action}`);
        if (["changes", "watch", "stop"].includes(action)) {
          return { account: wanted || "", ...marked(app, await syncCall(app, action, { calendarId, wanted, timeZone: timezone || "", ...sync })) };
        }
        if (action === "event" || action === "occurrences") {
          const entry = await connectedKey(app, Object.keys(CALENDARS), "calendar", wanted);
          const calendar = CALENDARS[entry.pluginId];
          if (action === "event") {
            return {
              account: entry.account,
              event: marked(app, await calendar.getCalendarEvent(entry.key, { eventId, calendarId, timeZone: timezone }))
            };
          }
          const found = await calendar.eventOccurrences(entry.key, { eventId, calendarId, from, to, timeZone: timezone });
          const cut = found.incomplete ? { howToAnswer: INCOMPLETE } : {};
          return { account: entry.account, ...marked(app, found), sayTimesAs: zoneName(found.timeZone), ...cut };
        }
        const accounts = await connectedKeys(app, Object.keys(CALENDARS), "calendar", wanted);
        if (action === "calendars") {
          // An account its connector keeps for themselves says so (`keptFor`, the sentence naming them), for anyone else:
          // they read it, and may not change it or link it to an app's layer (the calendar layer's available()).
          const kept = async (entry) =>
            entry.onlyConnectorWrites && !entry.addedByPerson ? { keptFor: (await keptByConnector(app, entry)).message } : {};
          return {
            accounts: await inTime(
              Promise.all(
                accounts.map(async (entry) => ({
                  account: entry.account,
                  calendars: marked(app, await CALENDARS[entry.pluginId].listCalendars(entry.key)),
                  ...await kept(entry)
                }))
              ),
              "Reading the calendars"
            )
          };
        }
        const read = await inTime(
          Promise.all(
            accounts.map(async (entry) => ({
              account: entry.account,
              // A search asks the calendar app for the words where it can (Google's `q`), so only those events are read.
              ...(await CALENDARS[entry.pluginId].calendarEvents(entry.key, { from, to, timeZone: timezone, ...(action === "search" ? { q: words.trim() } : {}) }))
            }))
          ),
          "Reading the calendar"
        );
        if (action === "search") {
          const wantedWords = words.toLowerCase().split(/\s+/u).filter(Boolean);
          // An app that can't search them (Outlook's calendar view) is matched here, by title, place or calendar.
          const matches = (event) =>
            wantedWords.every((word) => `${event.title} ${event.location || ""} ${event.calendar || ""}`.toLowerCase().includes(word));
          return {
            calendars: read.map(({ account: name, timeZone, events, searched }) => ({
              account: name,
              sayTimesAs: zoneName(timeZone),
              events: marked(app, searched ? events : events.filter(matches))
            })),
            ...(notWhole(read) ? { howToAnswer: notWhole(read) } : {})
          };
        }
        // Busy is every timed event that takes up time, in any calendar; free is what's left.
        const zoneUsed = read[0]?.timeZone || timezone;
        const busy = read
          .flatMap(({ events }) => events)
          .filter((event) => !event.allDay && event.blocksTime !== false && event.myAnswer !== "declined")
          .map((event) => [Date.parse(event.start), Date.parse(event.end)])
          .filter(([start, end]) => start < end)
          .sort((a, b) => a[0] - b[0])
          .reduce((merged, [start, end]) => {
            const last = merged.at(-1);
            if (last && start <= last[1]) last[1] = Math.max(last[1], end);
            else merged.push([start, end]);
            return merged;
          }, []);
        const [windowStart, windowEnd] = [Date.parse(zoned(from, zoneUsed)), Date.parse(zoned(to, zoneUsed))];
        const free = [];
        let cursor = windowStart;
        for (const [start, end] of busy) {
          if (start > cursor) free.push([cursor, Math.min(start, windowEnd)]);
          cursor = Math.max(cursor, end);
        }
        if (cursor < windowEnd) free.push([cursor, windowEnd]);
        const shown = ([start, end]) => ({ from: localTime(start, zoneUsed), to: localTime(end, zoneUsed) });
        return {
          checked: read.map((entry) => entry.account),
          sayTimesAs: zoneName(zoneUsed),
          busy: busy.map(shown),
          free: free.filter(([start, end]) => end > start).map(shown),
          howToAnswer: notWhole(read) ? `${ONE_ZONE} ${notWhole(read)}` : ONE_ZONE
        };
      } catch (error) {
        return failed(error);
      }
    }
    // A calendar's sync calls (D-214, D-246), for an app's scripts: one Google or Outlook account, by its address, each
    // provider answering in the same shapes, so an app keeps either in sync alike.
    async function syncCall(app, action, { calendarId, wanted, timeZone, syncToken, pageToken, ...channel }) {
      const { address, channelId, channelToken, resourceId } = channel;
      const entry = await connectedKey(app, Object.keys(CALENDARS), "calendar", wanted);
      const calendar = CALENDARS[entry.pluginId];
      if (action === "changes") {
        return calendar.calendarChanges(entry.key, { calendarId, syncToken, pageToken, ...(timeZone ? { timeZone } : {}) });
      }
      if (action === "watch") {
        if (!address || !channelId || !channelToken) return { error: "Give the address, channelId and channelToken." };
        // A calendar's notices go only to this copy's own webhooks (an app's, or the layers'), never an address a script
        // names elsewhere; one with no copy's address (a bot) points them nowhere (2026-12-06).
        if (!ownHook(app.hooksAt, address)) return { error: "Give this app's own webhook address." };
        return calendar.watchCalendar(entry.key, { calendarId, address, channelId, channelToken });
      }
      if (!channelId || !resourceId) return { error: "Give the channelId and resourceId." };
      return calendar.stopWatching(entry.key, { channelId, resourceId });
    }
    tools.calendarInfo = createTool(
      Object.freeze({
        id: "calendar_info",
        description:
          "More from the home's connected calendars (every account unless you name one): calendars lists them with whose they are; event reads one by id (and calendarId) from calendar_events; occurrences lists the dates of a repeating event (its repeats id) between from and to; availability gives the person's busy times and the free gaps between from and to, across all their calendars; search finds events whose title, place or notes contain words, between from and to.",
        inputSchema: inputOnce(`calendar_info:${infoActions}`, [account, statusLine, personAsked], () => z.object({
          action: z.enum(infoActions),
          acknowledgement: statusLine,
          from: z
            .string()
            .min(10)
            .max(25)
            .regex(LOCAL_TIME, LOCAL_TIME_WORDS)
            .optional()
            .describe("Start, local time, e.g. 2026-10-28T09:00 (occurrences, availability, search)"),
          to: z.string().min(10).max(25).regex(LOCAL_TIME, LOCAL_TIME_WORDS).optional().describe("End, local time (occurrences, availability, search)"),
          eventId: z.string().max(1100).optional().describe("For event: its id; for occurrences: the repeats id"),
          calendarId: z.string().max(500).optional().describe("Its calendarId from calendar_events (Google)"),
          words: z.string().max(200).optional().describe("For search"),
          // Outlook's are Graph's whole addresses, often past 500 characters (2026-12-05).
          syncToken: z.string().max(4000).optional().describe("For changes: the token the last changes gave"),
          pageToken: z.string().max(4000).optional().describe("For changes: the nextPageToken of the page before"),
          address: z.string().url().max(500).optional().describe("For watch: the app's webhook address"),
          channelId: z.string().max(64).optional().describe("For watch and stop: the channel's id"),
          channelToken: z.string().max(256).optional().describe("For watch: the token Google sends back with each notice"),
          resourceId: z.string().max(256).optional().describe("For stop: the resourceId watch gave"),
          timezone: zone("The person's IANA time zone from the Current state note; a Google calendar uses its own").optional(),
          account: account("One connected account, by its address or label; leave out to use them all")
        })),
        execute: (input, options) => calendarInfo(input, options)
      })
    );
  }
  const pickCalendar = (toolId, wanted) => pickOwn(toolId, CALENDARS, "calendar", wanted, NOT_OWN);
  /**
   * A calendar the person described ("my work calendar", "Kim's calendar") must be one whose name
   * or address says so; otherwise the bot asks first and adds nothing. A pick on a question
   * card after their message is their answer, so the calendar they picked is used. Only what the person the turn works
   * for wrote counts, in a chat with others (R4).
   */
  const describedCalendar = async () => {
    // A change with no chat behind it (the calendar layer's, an app's script's) names its calendar itself.
    if (conversationId == null) return "";
    const { said, picked } = await latestWords();
    if (picked) return "";
    const kind = /\b(?:my|our|the)\s+([a-z]+)\s+calendar\b/iu.exec(said)?.[1]?.toLowerCase();
    if (kind && !["own", "main", "primary", "usual", "normal", "personal"].includes(kind)) return kind;
    return /\b([A-Z][a-z]+)'s\s+calendar\b/u.exec(said)?.[1]?.toLowerCase() || "";
  };
  /** The person's latest message in this chat, and their pick on a question card since it, if any. */
  const latestWords = async () => {
    const latest = await turns.latestMessage(conversationId, { role: "user", kind: "text", authorUserId: String(userId) }, call);
    const picked = await turns.latestMessage(conversationId, { kind: "choice", answeredQuestion: true, ...(latest ? { afterId: String(latest.id) } : {}) }, call);
    return { said: String(latest?.body?.text || ""), picked };
  };
  /**
   * Whether the person asked for these invitations themselves (D-311): only when their latest message, or their pick on
   * a card since, names every address invited. "Get Sam and Priya sorted" names none, so the invitations ask first,
   * whatever the model set. A change with no chat behind it keeps what it was given.
   */
  const askedToInvite = async (personAsked, attendees = []) => {
    if (!personAsked || !attendees.length || conversationId == null) return Boolean(personAsked);
    const { said, picked } = await latestWords();
    const words = `${said} ${[].concat(picked?.body?.chosen ?? []).join(" ")}`.toLowerCase();
    return attendees.every((address) => words.includes(String(address).toLowerCase()));
  };
  /**
   * Whose the calendar is, kept with the change: a card for one someone else in the home connected names it in words, its
   * app, who connected it, and what tells it apart only when they connected two (tellApart), and so does the person's
   * rules' description of it. An app's script's change too, asking the person who pressed: its reads name nobody's
   * (whoseAccounts), but its card names whose the calendar is (addedByPerson), for that person to read.
   */
  const whoseCalendar = async (toolId, entry) => {
    const access = appFor(toolId);
    const whose = (await whoseAccounts({ ...access, script: false }, [{ ...entry, mine: entry.addedByPerson }])).get(entry.id);
    // Its card names it in words, by its app, and by what tells it apart only when its person connected two (2026-12-20).
    const apart = await tellApart(access, entry);
    const by = whose.connectedBy ? { connectedBy: whose.connectedBy } : {};
    return { app: entry.app, mine: whose.mine, ...by, ...(apart ? { tellApart: apart } : {}) };
  };
  const hourLater = (start) => new Date(Date.parse(`${start.slice(0, 16)}:00Z`) + 3600000).toISOString().slice(0, 16);
  // One event goes in one calendar: a second add of it in the same reply is refused.
  const added = new Map();
  async function addCalendarEvent({ acknowledgement, timezone, end, ...input }) {
    try {
      timezone = await zoneFor(timezone);
      if (end && end.slice(0, 16) <= input.start.slice(0, 16)) {
        return { error: `The end, ${end}, isn't after the start, ${input.start}, so nothing was added: give an end after the start.` };
      }
      const same = `${input.title.toLowerCase()}|${input.start}`;
      if (added.has(same)) {
        return { error: `You already added this event in this reply, to ${added.get(same)}. One event goes in one calendar.` };
      }
      const entry = await pickCalendar("add_calendar_event", input.account);
      const described = await describedCalendar();
      if (described && !entry.account.toLowerCase().includes(described)) {
        const all = await connectedKeys(appFor("add_calendar_event"), Object.keys(CALENDARS), "calendar").catch(() => []);
        return {
          error:
            `Nothing was added. The person asked for their "${described}" calendar, and none of the connected calendars is clearly ` +
            `that: ${all.map((key) => key.account).join("; ")}. Don't guess: ask which with ask_with_options, one card whose options ` +
            `are only these calendars, each with whose it is, plus connecting another one. No times or time zones in the card: the ` +
            `time stays as they said it. Add nothing until they pick; their pick is the answer, so then add it straight away.`
        };
      }
      added.set(same, entry.account);
      // An add that failed made nothing (or may have, which its refusal says): it can be tried again in this reply.
      const outcome = await attempt(
        "add_calendar_event",
        {
          ...input,
          end: end || hourLater(input.start),
          account: entry.account,
          ...await whoseCalendar("add_calendar_event", entry),
          timeZone: timezone,
          attendees: input.attendees || [],
          personAsked: await askedToInvite(input.personAsked, input.attendees)
        },
        acknowledgement
      ).catch((error) => {
        added.delete(same);
        throw error;
      });
      // The time is said once, in the zone named by sayTimesAs, without musing about others.
      const said =
        outcome.status === "done"
          ? { ...outcome, note: "Say the time once, in the words of sayTimesAs; don't wonder about other time zones." }
          : outcome;
      return end ? said : { ...said, lengthGuessed: "one hour" };
    } catch (error) {
      return failed(error);
    }
  }
  tools.addCalendarEvent = createTool(
    Object.freeze({
      id: "add_calendar_event",
      description:
        'Add a new event to one of the person\'s connected calendars (Google Calendar or Outlook). For "my calendar", leave ' +
        "account out: the tool itself picks the person's own primary calendar, even when their address is connected in two apps, so don't ask which. Name an account only for someone else's calendar, or when the person names one. Check for clashes with calendar_events first. Invite people only when the person asked you to. To invite someone to an event that already exists, or move it, use change_calendar_event instead.",
      inputSchema: inputOnce("add_calendar_event", [account, statusLine, personAsked], () => z.object({
        acknowledgement: statusLine,
        title: z.string().min(1).max(200),
        start: z.string().min(16).max(25).regex(LOCAL_MINUTE, LOCAL_MINUTE_WORDS).describe("Local start time in the account's time zone, e.g. 2026-10-28T13:00"),
        calendarId: z.string().max(300).optional().describe("One calendar of the account, by its id from calendar_info's calendars; leave out for its main one"),
        end: z.string().min(16).max(25).regex(LOCAL_MINUTE, LOCAL_MINUTE_WORDS).optional().describe("Local end time; leave out for one hour, and then say you guessed the length"),
        timezone: zone("The person's IANA time zone from the Current state note; a Google calendar uses its own"),
        location: z.string().max(300).optional(),
        description: z.string().max(2000).optional(),
        attendees: z.array(z.string().email()).max(20).optional().describe("Email addresses to invite"),
        account: account("Whose calendar, by its address or label; leave out for the person's own"),
        personAsked
      })),
      execute: (input, options) => addCalendarEvent(input, options)
    })
  );
  // Changing, removing and answering start from an event found with calendar_events, which is
  // read again here so the card says what it really is.
  const eventInput = {
    acknowledgement: statusLine,
    account: account("The connected calendar account the event is in, by its address or label; leave out for the person's own"),
    eventId: z.string().min(1).max(1100).describe("The event's id from calendar_events"),
    calendarId: z.string().max(500).optional().describe("Its calendarId from calendar_events (Google)"),
    timezone: zone("The person's IANA time zone from the Current state note"),
    personAsked
  };
  const findEvent = async (toolId, { account: wanted, eventId, calendarId, timezone: given, personAsked: asked }) => {
    const timezone = await zoneFor(given);
    const entry = await pickCalendar(toolId, wanted);
    const event = await CALENDARS[entry.pluginId].getCalendarEvent(entry.key, { eventId, calendarId, timeZone: timezone });
    return {
      event,
      base: {
        account: entry.account,
        ...await whoseCalendar(toolId, entry),
        eventId,
        calendarId,
        timeZone: timezone,
        title: event.title,
        start: event.start,
        guests: event.attendees?.length || 0,
        personAsked: Boolean(asked)
      }
    };
  };
  async function changeCalendarEvent({ acknowledgement, title, start, end, location, description, attendees, ...which }) {
    try {
      const { base } = await findEvent("change_calendar_event", which);
      return await attempt(
        "change_calendar_event",
        {
          ...base,
          title: title || base.title,
          start,
          end,
          location,
          description,
          attendees: attendees || [],
          personAsked: await askedToInvite(base.personAsked, attendees)
        },
        acknowledgement
      );
    } catch (error) {
      return failed(error);
    }
  }
  tools.changeCalendarEvent = createTool(
    Object.freeze({
      id: "change_calendar_event",
      description:
        "Change an event on the home's connected calendar: move it, rename it, change its place or notes, or invite more people to it. Give only what changes.",
      inputSchema: inputOnce("change_calendar_event", [account, statusLine, personAsked], () => z.object({
        ...eventInput,
        title: z.string().min(1).max(200).optional().describe("A new title"),
        start: z.string().min(16).max(25).regex(LOCAL_MINUTE, LOCAL_MINUTE_WORDS).optional().describe("New local start time"),
        end: z.string().min(16).max(25).regex(LOCAL_MINUTE, LOCAL_MINUTE_WORDS).optional().describe("New local end time"),
        location: z.string().max(300).optional(),
        description: z.string().max(2000).optional(),
        attendees: z.array(z.string().email()).max(20).optional().describe("Email addresses to add as guests")
      })),
      execute: (input, options) => changeCalendarEvent(input, options)
    })
  );
  async function deleteCalendarEvent({ acknowledgement, ...which }) {
    try {
      const { base } = await findEvent("delete_calendar_event", which);
      return await attempt("delete_calendar_event", base, acknowledgement);
    } catch (error) {
      return failed(error);
    }
  }
  tools.deleteCalendarEvent = createTool(
    Object.freeze({
      id: "delete_calendar_event",
      description:
        "Remove an event from the home's connected calendar, when they ask. For an event with guests, the calendar sends them its cancellation.",
      inputSchema: inputOnce("delete_calendar_event", [account, statusLine, personAsked], () => z.object(eventInput)),
      execute: (input, options) => deleteCalendarEvent(input, options)
    })
  );
  async function answerInvitation({ acknowledgement, answer, ...which }) {
    try {
      const { event, base } = await findEvent("answer_invitation", which);
      if (event.organiser === "the person") {
        return { error: "The person organised this event themselves, so there's no invitation to answer." };
      }
      return await attempt("answer_invitation", { ...base, answer }, acknowledgement);
    } catch (error) {
      return failed(error);
    }
  }
  tools.answerInvitation = createTool(
    Object.freeze({
      id: "answer_invitation",
      description:
        "Accept, decline or answer maybe to an invitation on the home's connected calendar (an event someone else organised); the organiser is told.",
      inputSchema: inputOnce("answer_invitation", [account, statusLine, personAsked], () => z.object({ ...eventInput, answer: z.enum(["accept", "decline", "maybe"]) })),
      execute: (input, options) => answerInvitation(input, options)
    })
  );
  return tools;
}
