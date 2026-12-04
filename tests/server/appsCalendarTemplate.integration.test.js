import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The Calendar app on the home's calendar layer (D-214, D-246): its Calendars screen lists the home's Google and Outlook
// calendars and links one with a switch, its events coming in and its changes coming live; Today shows each event in
// its calendar's colour; a linked event changes in its Google or Outlook calendar first, through the home's connected
// app as the person pressing Change or Remove, and here only once that calendar took it; when it refuses, or waits for
// the person's yes, nothing changes here and they read why. A rule refuses any other change to a linked event's details
// (a form, the Data tab, a bot's record tools), so the two never drift apart. Stand-ins answer for Google and Outlook.

const BEFORE = await templateBefore("calendarTemplateBefore.json");
const FAR = "2099-01-01T00:00:00.000Z";
const today = new Date().toISOString().slice(0, 10);

/**
 * The home's connected Google Calendar and Outlook as apps' scripts reach them (mercbot.app-connected), answering as
 * appConnected.js's `run` does: calendar_info's calls by their action (the accounts' calendars, what changed, live
 * notices opened or stopped); a change made is `{ status: "done", result }`, one the person's approval rules ask about is
 * kept for them and answered `waiting_for_approval`, and a refusal throws its reason. `next` says how a change is
 * answered; `events` what each calendar's changes read in.
 */
function providers() {
  const calls = [];
  const asked = [];
  const stand = {
    calls,
    asked,
    next: "done",
    events: { "google-calendar": [], outlook: [] },
    syncToken: "t1",
    usable: (id) => ["google-calendar", "outlook"].includes(id),
    choices: async () => [{ id: "google-calendar", name: "Google Calendar" }, { id: "outlook", name: "Outlook" }],
    actions: async () => [],
    guide: async () => "",
    runConfirmed: async () => "Done.",
    appBot: async () => null,
    async run(_call, request, mode, outcome) {
      const { app, action, input, account } = request;
      if (action === "calendar_info") {
        asked.push({ app, account, ...input });
        if (input.action === "calendars") {
          return app === "outlook"
            ? { accounts: [{ account: "pat@work.example", calendars: [{ id: "cal-1", name: "Work", primary: true, access: "writer", colour: "#e74856" }] }] }
            : { accounts: [{ account: "pat@example.com", calendars: [{ id: "family@group", name: "Family", access: "owner", colour: "#9fe1e7" }] }] };
        }
        if (input.action === "watch") return { channelId: app === "outlook" ? "sub-1" : input.channelId, resourceId: "res-1", ends: FAR };
        if (input.action === "changes") return { expired: false, events: stand.events[app], nextPageToken: "", syncToken: stand.syncToken };
        return { stopped: true };
      }
      calls.push({ app, action, input, account, mode });
      if (stand.next === "waiting") {
        outcome.waiting.push({ actionId: action, args: { ...input, personAsked: true }, question: "Shall I change \"Dentist\"?" });
        return { status: "waiting_for_approval", note: "Nothing has been done yet: the person is asked to confirm it." };
      }
      if (stand.next !== "done") throw Object.assign(new Error(stand.next), { code: "apps_connected_refused" });
      outcome.made.push(action);
      return { status: "done", result: { title: input.title, ...(action === "add_calendar_event" ? { id: "g-new", etag: "n1" } : {}) } };
    }
  };
  return stand;
}

const DENTIST = { title: "Dentist", starts: "2030-03-04T15:00:00.000Z", ends: "2030-03-04T15:30:00.000Z", status: "Confirmed", notes: "Bring the forms" };
const MOVED = { title: "Dentist at 4", starts: "2030-03-04T16:00:00.000Z", ends: "2030-03-04T16:30:00.000Z", notes: "Bring the forms" };
/** A record's link or person as its id, as the gate gives it. */
const idOf = (value) => (value && typeof value === "object" ? String(value.id) : value === null || value === undefined ? null : String(value));

test("the Calendar app links the home's calendars and changes a linked event in its calendar first", async (context) => {
  const stand = providers();
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "calendar test secret" });
  const home = await appsHome(context, { slug: "calendar-layer-app", env, extras: { inputs: { "mercbot.app-connected": stand } } });
  const ctx = await asOwner(home);
  const { gate, apps, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // An owner lets the app use the home's Google Calendar and Outlook, in its Logic tab (D-136).
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const allowed = await owner("PUT", `/api/w/${home.workspace.slug}/apps/${app.slug}/connected-access`, { apps: ["google-calendar", "outlook"] });
  assert.deepEqual([allowed.status, allowed.body], [200, { allowed: ["google-calendar", "outlook"] }]);
  const appId = (await apps.find(app.slug, home.options)).id;
  // The Calendars screen's ready-made part, as the person's page asks it.
  const part = async (op, input = {}) => {
    const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/calendars`, { screen: "calendars", path: "content/0", op, input });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const press = async (script, input) => {
    stand.calls.length = 0;
    const out = { confirms: [] };
    const result = await scripts.runNamed("action", appId, script, input, { kind: "button" }, null, home.options, out);
    return { result, confirms: out.confirms.map((confirm) => confirm.question) };
  };
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  // A record as the gate keeps it (by field id), read by its fields' keys.
  const tables = await home.apps.registry.loadTables(home.options);
  const byKey = (key, record) => Object.fromEntries(tables.find((table) => table.key === key).fields.map((field) => [field.key, record[field.id]]));
  const read = async (key, id) => byKey(key, await gate.get(ctx, key, id));
  const all = async (key) => (await gate.read(ctx, key, { page: { size: 50, number: 1 } })).records.map((record) => ({ id: String(record.id), ...byKey(key, record) }));
  const eventNow = async (id) => {
    const { title, starts, ends, status, notes } = await read("events", id);
    return { title, starts, ends, status, notes };
  };
  const linkNow = async (id) => {
    const { external_id: externalId, changed_here: changedHere } = await read("calendar_events", id);
    return { externalId, changedHere };
  };
  const now = new Date().toISOString();
  stand.events["google-calendar"] = [
    { id: "g-swim", etag: "1", title: "Swim", start: now, end: new Date(Date.now() + 3600000).toISOString(), cancelled: false, description: "" },
    { id: "g-fair", etag: "1", title: "Fair", start: today, end: today, cancelled: false, description: "" }
  ];
  stand.events.outlook = [{ id: "o-standup", etag: "1", title: "Standup", start: now, end: new Date(Date.now() + 900000).toISOString(), cancelled: false, description: "" }];

  await context.test("the Calendars screen lists the home's Google and Outlook calendars, each with its colour, none linked yet", async () => {
    const shown = await part("available");
    assert.deepEqual(shown.calendars.map((entry) => [entry.provider, entry.account, entry.id, entry.name, entry.colour, entry.linked]), [
      ["Google", "pat@example.com", "family@group", "Family", "#9fe1e7", null],
      ["Outlook", "pat@work.example", "cal-1", "Work", "#e74856", null]
    ]);
    assert.deepEqual(shown.problems, []);
  });

  let family = null;
  let work = null;
  await context.test("switching a calendar on links it for the home: its events come in, and its changes are asked to come live", async () => {
    const linked = await part("link", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7" });
    assert.deepEqual({ ...linked, id: undefined }, { id: undefined, changed: 2, done: true, total: 2 });
    family = String(linked.id);
    const [calendar] = await all("calendars");
    assert.deepEqual(
      [calendar.id, calendar.name, calendar.provider, calendar.account, calendar.external_id, calendar.colour, calendar.cursor, idOf(calendar.linked_by)],
      [family, "Family", "Google", "pat@example.com", "family@group", "#9fe1e7", "t1", home.userId]
    );
    const watch = stand.asked.find((entry) => entry.action === "watch");
    assert.match(watch.address, /^https:\/\/copy\.test\/api\/hooks\/layers\/\d+\.\d+\.[\w-]+$/u);
    assert.equal(calendar.channel_id, watch.channelId);
    assert.deepEqual((await all("events")).map((event) => event.title).sort(), ["Fair", "Swim"]);
    work = String((await part("link", { provider: "Outlook", account: "pat@work.example", id: "cal-1", name: "Work", colour: "#e74856" })).id);
    assert.deepEqual((await part("available")).calendars.map((entry) => entry.linked), [family, work], "the part shows both linked");
  });

  await context.test("Today lists today's events, each with its calendar's name and colour, an all-day one as such", async () => {
    const rows = await query("day", "events_shown");
    assert.deepEqual(rows.map((row) => [row.title, row.all_day, row.calendar, row.colour]).sort(), [
      ["Fair", true, "Family", "teal"],
      ["Standup", false, "Work", "red"],
      ["Swim", false, "Family", "teal"]
    ]);
  });

  await context.test("an event's page names its calendar and where it's kept", async () => {
    const swim = (await all("events")).find((event) => event.title === "Swim");
    assert.deepEqual(await query("event", "calendar", { id: swim.id }), [{ id: family, name: "Family", provider: "Google", linked: true, words: "Family · Google Calendar" }]);
  });

  /** A new event of its own, linked to the Family calendar's g-<n> when `linked`. */
  let made = 0;
  async function anEvent({ linked = true, calendar = family } = {}) {
    const event = await gate.create(ctx, "events", DENTIST);
    const externalId = `g-${(made += 1)}`;
    const link = linked ? await gate.create(ctx, "calendar_events", { event: event.id, calendar, external_id: externalId, changed_here: false }) : null;
    return { event, link, externalId };
  }

  await context.test("Change sends Google the same moments the event has, then changes it here", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed here and in Google Calendar." }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "google-calendar",
      action: "change_calendar_event",
      input: { eventId: externalId, calendarId: "family@group", title: "Dentist at 4", start: "2030-03-04T16:00:00Z", end: "2030-03-04T16:30:00Z", description: "Bring the forms" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: true });
  });

  await context.test("Change of an Outlook calendar's event changes it in Outlook first", async () => {
    const { event, externalId } = await anEvent({ calendar: work });
    stand.next = "done";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed here and in Outlook Calendar." }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "outlook",
      action: "change_calendar_event",
      input: { eventId: externalId, calendarId: "cal-1", title: "Dentist at 4", start: "2030-03-04T16:00:00Z", end: "2030-03-04T16:30:00Z", description: "Bring the forms" },
      account: "pat@work.example",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
  });

  await context.test("when Google refuses a change, nothing changes here and the person reads why", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "That event was deleted";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar didn't take the change, so nothing changed: That event was deleted." },
      confirms: []
    });
    assert.equal(stand.calls.length, 1);
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  await context.test("a change waiting for the person's yes in Google changes nothing here yet", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "waiting";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar is waiting for your yes, so nothing has changed here yet: it shows here once it has it." },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  await context.test("Change of an event of the home's own changes it here and asks nothing of Google", async () => {
    const { event } = await anEvent({ linked: false });
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed." }, confirms: [] });
    assert.deepEqual(stand.calls, []);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
  });

  await context.test("Remove deletes a linked event in Google first, then cancels it here, unlinks it and goes back to the month", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), { result: { notify: "Removed.", go: { screen: "month" } }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "google-calendar",
      action: "delete_calendar_event",
      input: { eventId: externalId, calendarId: "family@group" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, status: "Cancelled" });
    assert.deepEqual(await linkNow(link.id), { externalId: null, changedHere: true }, "no longer linked");
  });

  await context.test("when Google refuses a removal, the event stays and the person reads why", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "Not allowed";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar didn't remove it, so it's still here: Not allowed." },
      confirms: []
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  await context.test("a removal waiting for the person's yes in Google leaves the event here", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "waiting";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar is waiting for your yes, so it's still here: it goes once it has been removed there." },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  // Write-through (D-253): a change made anywhere goes to the event's calendar first, as the person who linked it.
  await context.test("a person's change to a linked event in a form or the Data tab goes to Google Calendar first", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    stand.calls.length = 0;
    await gate.update(ctx, "events", event.id, { starts: MOVED.starts, ends: MOVED.ends });
    assert.deepEqual(stand.calls.map(({ app, action, input, account, mode }) => [app, action, input.eventId, input.start, input.personAsked, account, mode]), [
      ["google-calendar", "change_calendar_event", externalId, "2030-03-04T16:00:00Z", true, "pat@example.com", "button"]
    ]);
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, starts: MOVED.starts, ends: MOVED.ends });
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: true });
  });

  await context.test("when Google refuses a form's change, nothing changes here and the person reads why", async () => {
    const { event } = await anEvent();
    stand.next = "That event was deleted";
    await assert.rejects(gate.update(ctx, "events", event.id, { title: "Dentist (moved)" }), {
      statusCode: 422, code: "apps_layer_refused", message: "Google Calendar didn't take the change, so nothing changed: That event was deleted."
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  await context.test("a bot's change to a linked event waits for the person's yes, and changes nothing here yet", async () => {
    const { event } = await anEvent();
    stand.next = "waiting";
    stand.calls.length = 0;
    const bot = home.ctx({ type: "bot", id: "77", name: "Planner" }, { kind: "bot" });
    await assert.rejects(gate.update(bot, "events", event.id, { title: "Dentist (moved)" }), { statusCode: 409, code: "apps_layer_waiting" });
    assert.equal(stand.calls[0].input.personAsked, undefined, "a bot's change is not the person's own");
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  await context.test("putting a linked event away removes it in Google Calendar first", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    stand.calls.length = 0;
    await gate.markObsolete(ctx, "events", event.id);
    assert.deepEqual(stand.calls.map(({ action, input }) => [action, input.eventId]), [["delete_calendar_event", externalId]]);
    assert.deepEqual(await linkNow(link.id), { externalId: null, changedHere: true });
    assert.equal((await gate.get(ctx, "events", event.id)).obsolete, true);
  });

  await context.test("a new event made anywhere goes to the calendar chosen for new events first, and links to it", async () => {
    assert.deepEqual(await part("newEvents", { id: family }), { newEvents: family });
    assert.equal((await part("available")).calendars[0].status.newEvents, true, "the part shows where new events go");
    stand.next = "done";
    stand.calls.length = 0;
    const made = await gate.create(ctx, "events", { title: "Lap pool", starts: "2030-03-04T15:00:00.000Z", status: "Confirmed" });
    assert.deepEqual(stand.calls.map(({ action, input }) => [action, input.calendarId, input.start, input.end]), [["add_calendar_event", "family@group", "2030-03-04T15:00:00Z", "2030-03-04T16:00:00Z"]]);
    const [link] = (await all("calendar_events")).filter((entry) => idOf(entry.event) === String(made.id));
    assert.deepEqual([idOf(link.calendar), link.external_id, link.version], [family, "g-new", "n1"]);
    stand.next = "Calendar is read-only";
    const before = (await all("events")).length;
    await assert.rejects(gate.create(ctx, "events", { title: "Gym", starts: "2030-03-05T15:00:00.000Z" }), { statusCode: 422, code: "apps_layer_refused" });
    assert.equal((await all("events")).length, before, "refused there, nothing added here");
    stand.next = "done";
    assert.deepEqual(await part("newEvents", { id: "" }), { newEvents: null });
  });

  await context.test("a linked event's status changes only by cancelling it", async () => {
    const { event } = await anEvent();
    await assert.rejects(gate.update(ctx, "events", event.id, { status: "Planned" }), { statusCode: 409, code: "apps_layer_locked" });
  });

  await context.test("a bulk change (a bot's sheet of changes) to a linked event's details is refused, of every provider", async () => {
    const fieldId = (key) => tables.find((table) => table.key === "events").fields.find((entry) => entry.key === key).id;
    const retitled = (event) => [{ id: event.id, values: { [fieldId("title")]: "Dentist at 4" } }];
    const { event } = await anEvent();
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(event)), {
      statusCode: 409,
      code: "apps_layer_locked",
      message: "This event is in Google Calendar: change it with Change on its page in the Calendar app (or ask Planner), so Google Calendar changes too."
    });
    await assert.rejects(gate.changeRecords(ctx, "events", [{ id: event.id, obsolete: true }]), { statusCode: 409, code: "apps_layer_locked" });
    assert.deepEqual(await eventNow(event.id), DENTIST, "nothing changed here, so it never drifts from Google");
    const club = await gate.create(ctx, "calendars", { name: "Club", provider: "CalDAV", account: "pat at dav.example", external_id: "https://dav.example/cal/club/" });
    const { event: clubEvent } = await anEvent({ calendar: club.id });
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(clubEvent)), {
      statusCode: 409,
      message: "This event is in the CalDAV calendar: change it with Change on its page in the Calendar app (or ask Planner), so the CalDAV calendar changes too."
    });
    const feed = await gate.create(ctx, "calendars", { name: "Holidays", provider: "Calendar feed", account: "Holidays", external_id: "https://feeds.example/holidays.ics" });
    const { event: holiday } = await anEvent({ calendar: feed.id });
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(holiday)), {
      statusCode: 409,
      message: "This event comes from a calendar feed, which is read-only here: it changes where the feed is published."
    });
  });

  await context.test("an event of the home's own changes freely in a form", async () => {
    const { event } = await anEvent({ linked: false });
    await gate.update(ctx, "events", event.id, { title: "Dentist at 4" });
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, title: "Dentist at 4" });
  });

  await context.test("Google's notices with the calendar's own token bring it up to date once a batch", async () => {
    const watch = stand.asked.find((entry) => entry.action === "watch" && entry.app === "google-calendar");
    stand.events["google-calendar"] = [{ id: "g-swim", etag: "2", title: "Swim at 4", start: now, end: now, cancelled: false, description: "" }];
    stand.syncToken = "t2";
    const headers = JSON.stringify({ "x-goog-channel-id": watch.channelId, "x-goog-channel-token": watch.channelToken, "x-goog-resource-state": "exists" });
    for (const n of [1, 2, 3]) await gate.create(ctx, "calendar_notices", { body: "", headers, received: `2030-03-05T07:0${n}:00.000Z` });
    stand.asked.length = 0;
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
    assert.deepEqual(stand.asked, [{ app: "google-calendar", account: "pat@example.com", action: "changes", calendarId: "family@group", syncToken: "t1", pageToken: "", pageSize: 25 }]);
    assert.equal((await read("calendars", family)).cursor, "t2");
    assert.deepEqual((await all("events")).filter((event) => event.title.startsWith("Swim")).map((event) => event.title), ["Swim at 4"]);
  });

  await context.test("unlinking a calendar keeps its events, which then change freely as the home's own", async () => {
    assert.equal(await part("unlink", { id: family }), true);
    const calendar = await read("calendars", family);
    assert.deepEqual([calendar.provider, calendar.channel_id ?? null], ["This app", null]);
    const swim = (await all("events")).find((event) => event.title === "Swim at 4");
    await gate.update(ctx, "events", swim.id, { title: "Swim, ours now" });
    assert.equal((await eventNow(swim.id)).title, "Swim, ours now");
    assert.deepEqual(await query("event", "calendar", { id: swim.id }), [{ id: family, name: "Family", provider: "This app", linked: false, words: "Family · kept in this app" }]);
  });
});

// Existing homes (D-169): an app made from the Calendar as it was, before the calendar layer, takes the new version. Its
// calendars move to the home's shared calendars and its events' links to calendar_events, so nothing is linked twice
// and a linked event still changes in Google first; each calendar keeps its sync position, and its live changes are
// asked for again at the next catch-up (no end kept), which first stops the old channel it keeps.
test("an app on the old Calendar takes the new one: its calendars and its events' links move to the home's shared calendars", async (context) => {
  const { home, ctx, app, takeUpdate, records } = await oldTemplateApp(context, { key: "calendar", slug: "calendar-update", before: BEFORE });
  const { gate } = home.apps;
  const swim = await gate.create(ctx, "events", { title: "Swim", starts: "2030-03-05T07:00:00.000Z", ends: "2030-03-05T08:00:00.000Z", status: "Confirmed" });
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: "2030-03-06T12:00:00.000Z", ends: "2030-03-06T12:00:00.000Z", status: "Confirmed" });
  const lunch = await gate.create(ctx, "events", { title: "Lunch", starts: "2030-03-05T12:00:00.000Z", status: "Confirmed" });
  const family = await gate.create(ctx, "cal_calendars", {
    name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group", sync_token: "t9", page_token: "p2", events_in: 2,
    channel_id: "ch-old", channel_token: "old-secret", channel_resource: "res-9", channel_ends: "2030-03-10T00:00:00.000Z", synced: "2030-03-04T09:00:00.000Z",
    channel_problem: "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Not Found."
  });
  await gate.create(ctx, "cal_calendars", { name: "Our calendar", source: "This app" });
  await gate.create(ctx, "cal_event_links", { event: swim.id, calendar: family.id, external_id: "g-1", etag: "\"7\"", changed_here: false });
  await gate.create(ctx, "cal_event_links", { event: fair.id, calendar: family.id, external_id: "g-2", etag: "\"8\"", all_day: true, day: "2030-03-06", changed_here: true });
  const before = await records(["events"]);

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const tables = await home.apps.registry.loadTables(home.options);
  const byKey = (key, record) => Object.fromEntries(tables.find((table) => table.key === key).fields.map((field) => [field.key, record[field.id] ?? null]));
  const after = await records(["events", "calendars", "calendar_events"]);
  assert.deepEqual(after.events, before.events, "every event exactly as it was");
  const calendars = after.calendars.map((record) => ({ id: String(record.id), ...byKey("calendars", record) }));
  assert.deepEqual(calendars.map((calendar) => [
    calendar.name, calendar.provider, calendar.account, calendar.external_id, calendar.cursor, calendar.page_cursor, Number(calendar.events_in ?? 0),
    calendar.channel_id, calendar.channel_resource, calendar.channel_ends, calendar.synced, calendar.live_problem
  ]), [
    ["Family", "Google", "pat@example.com", "family@group", "t9", "p2", 2, "ch-old", "res-9", null, "2030-03-04T09:00:00.000Z",
      "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Not Found."],
    ["Our calendar", "This app", null, null, null, null, 0, null, null, null, null, null]
  ]);
  const links = after.calendar_events.map((record) => byKey("calendar_events", record));
  assert.deepEqual(links.map((link) => [idOf(link.event), idOf(link.calendar), link.external_id, link.version, link.all_day ?? false, link.day, link.changed_here]), [
    [String(swim.id), calendars[0].id, "g-1", "\"7\"", false, null, false],
    [String(fair.id), calendars[0].id, "g-2", "\"8\"", true, "2030-03-06", true]
  ]);
  // A linked event still changes in its calendar first (no Google is connected here); one of the home's own changes freely.
  await assert.rejects(gate.update(ctx, "events", swim.id, { title: "Swim at 9" }), { code: "apps_layer_refused" }, "no Google here, so Google can't take it");
  await gate.update(ctx, "events", lunch.id, { title: "Long lunch" });
  // A calendar is linked, so Month no longer asks to bring calendars in.
  const linked = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "month", query: "linked" });
  assert.deepEqual(linked.totals.map((group) => [group.key, group.count]), [["Google", 1]]);
});
