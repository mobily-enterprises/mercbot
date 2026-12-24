import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asMember, asOwner, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { createHomeZone, onDay } from "../../packages/apps/src/server/homeZone.js";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The Calendar app on the home's calendar layer (D-214, D-246): its Calendars screen lists the home's Google and Outlook
// calendars and links one with a switch, its events coming in and its changes coming live; Today shows each event in
// its calendar's colour; a linked event changes in its Google or Outlook calendar first, through the home's connected
// app as the person pressing Change or Remove, and here only once that calendar took it; when it refuses, or waits for
// the person's yes, nothing changes here and they read why. A rule refuses any other change to a linked event's details
// (a form, the Data tab, a bot's record tools), so the two never drift apart. Stand-ins answer for Google and Outlook.

const BEFORE = await templateBefore("calendarTemplateBefore.json");
const { TEMPLATES } = __testables;
const FAR = "2099-01-01T00:00:00.000Z";
/** The day Today is asked on (the home's day, on the clock an app's test sets, homeZone.js `onDay`), and a moment in it. */
const today = "2030-03-04";
const now = "2030-03-04T10:00:00.000Z";
const later = (minutes) => new Date(Date.parse(now) + minutes * 60000).toISOString();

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
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    async run(_call, request, mode, outcome) {
      const { app, action, input, account } = request;
      if (action.startsWith("calendar_info.")) {
        const sub = action.slice("calendar_info.".length);
        asked.push({ app, account, action: sub, ...input });
        if (sub === "calendars") {
          return app === "outlook"
            ? { accounts: [{ account: "pat@work.example", calendars: [{ id: "cal-1", name: "Work", primary: true, access: "writer", colour: "#e74856" }] }] }
            : { accounts: [{ account: "pat@example.com", calendars: [{ id: "family@group", name: "Family", access: "owner", colour: "#9fe1e7" }] }] };
        }
        if (sub === "watch") return { channelId: app === "outlook" ? "sub-1" : input.channelId, resourceId: "res-1", ends: FAR };
        if (sub === "changes") return { expired: false, events: stand.events[app], nextPageToken: "", syncToken: stand.syncToken };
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

/**
 * A home with the Calendar app installed and published, allowed the home's Google Calendar and Outlook, and its Family
 * (Google) and Work (Outlook) calendars linked from the Calendars part, with what the part answered on the way; and the
 * helpers its tests read and press it with. Its cleanups join `cleanup`.
 */
async function calendarWorld(cleanup, slug) {
  const stand = providers();
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "calendar test secret" });
  const home = await appsHome(cleanup, { slug, env, extras: { inputs: { "mercbot.app-connected": stand } } });
  const ctx = await asOwner(home);
  const { gate, apps, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  // The Calendars screen's ready-made part, as the person's page asks it.
  const part = async (op, input = {}) => {
    const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/calendars`, { screen: "calendars", path: "content/0", op, input });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const fresh = await part("available");

  // An owner lets the app use the home's Google Calendar and Outlook, in its Logic tab (D-136).
  const allowed = await owner("PUT", `/api/w/${home.workspace.slug}/apps/${app.slug}/connected-access`, { apps: ["google-calendar", "outlook"] });
  assert.deepEqual([allowed.status, allowed.body], [200, { allowed: ["google-calendar", "outlook"] }]);
  const appId = (await apps.find(app.slug, home.options)).id;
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
  stand.events["google-calendar"] = [
    { id: "g-swim", etag: "1", title: "Swim", start: now, end: later(60), cancelled: false, description: "" },
    { id: "g-fair", etag: "1", title: "Fair", start: today, end: today, cancelled: false, description: "" }
  ];
  stand.events.outlook = [{ id: "o-standup", etag: "1", title: "Standup", start: now, end: later(15), cancelled: false, description: "" }];
  /** A gate ctx as the layer itself (its writes pass the locks, D-252): what links a calendar, or an event to one, is its. */
  const asLayer = { ...ctx, layer: true };

  // Switching the Family and Work calendars on, in the Calendars part.
  const listed = await part("available");
  const linked = await part("link", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7" });
  const family = String(linked.id);
  const linking = { linked, calendars: await all("calendars"), watch: stand.asked.find((entry) => entry.action === "watch"), titles: (await all("events")).map((event) => event.title).sort() };
  const work = String((await part("link", { provider: "Outlook", account: "pat@work.example", id: "cal-1", name: "Work", colour: "#e74856" })).id);
  linking.shown = (await part("available")).calendars.map((entry) => entry.linked);

  /** A new event of its own, linked to the Family calendar's g-<n> when `linked`. */
  let made = 0;
  async function anEvent({ linked: isLinked = true, calendar = family } = {}) {
    const event = await gate.create(ctx, "events", DENTIST);
    const externalId = `g-${(made += 1)}`;
    const link = isLinked ? await gate.create(asLayer, "calendar_events", { event: event.id, calendar, external_id: externalId, changed_here: false }) : null;
    return { event, link, externalId };
  }
  return {
    stand, home, ctx, gate, apps, scripts, app, part, press, query, tables, read, all, eventNow, linkNow, asLayer, family, work, anEvent,
    seen: { fresh, listed, linking }
  };
}

const notAllowed = (provider, plugin) => ({ provider, problem: `this app may not use ${plugin}: the home's owners and admins allow connected accounts in the app's Logic tab`, notAllowed: true });

// One home and Calendar app for these tests, set up once: each test makes the events it changes, sets how the stand-ins
// answer, and puts back any access or choice it changes.
describe("the Calendar app links the home's calendars and changes a linked event in its calendar first", () => {
  const cleanup = cleanupStack({ after });
  let stand, home, ctx, gate, apps, app, part, press, query, tables, read, all, eventNow, linkNow, asLayer, family, work, anEvent, seen;
  before(async () => {
    ({ stand, home, ctx, gate, apps, app, part, press, query, tables, read, all, eventNow, linkNow, asLayer, family, work, anEvent, seen } =
      await calendarWorld(cleanup, "calendar-layer-app"));
  });
  beforeEach(() => {
    stand.next = "done";
    stand.calls.length = 0;
  });

  test("a fresh Calendar app's Calendars part names every kind of calendar it may link, each not allowed yet: Google, Outlook, CalDAV and feeds", () => {
    assert.deepEqual(seen.fresh, {
      calendars: [],
      problems: [notAllowed("Google", "google-calendar"), notAllowed("Outlook", "outlook"), notAllowed("CalDAV", "caldav"), notAllowed("Calendar feed", "ics-feed")]
    });
  });

  test("the Calendars screen lists the home's Google and Outlook calendars, each with its colour, none linked yet", () => {
    assert.deepEqual(seen.listed.calendars.map((entry) => [entry.provider, entry.account, entry.id, entry.name, entry.colour, entry.linked]), [
      ["Google", "pat@example.com", "family@group", "Family", "#9fe1e7", null],
      ["Outlook", "pat@work.example", "cal-1", "Work", "#e74856", null]
    ]);
    assert.deepEqual(seen.listed.problems, [notAllowed("CalDAV", "caldav"), notAllowed("Calendar feed", "ics-feed")]);
  });

  test("switching a calendar on links it for the home: its events come in, and its changes are asked to come live", () => {
    const { linked, calendars: [calendar], watch, titles, shown } = seen.linking;
    assert.deepEqual({ ...linked, id: undefined }, { id: undefined, changed: 2, done: true, total: 2 });
    assert.deepEqual(
      [calendar.id, calendar.name, calendar.provider, calendar.account, calendar.external_id, calendar.colour, calendar.cursor, idOf(calendar.linked_by)],
      [family, "Family", "Google", "pat@example.com", "family@group", "#9fe1e7", "t1", home.userId]
    );
    assert.match(watch.address, /^https:\/\/copy\.test\/api\/hooks\/layers\/\d+\.\d+\.[\w-]+$/u);
    assert.equal(calendar.channel_id, watch.channelId);
    assert.deepEqual(titles, ["Fair", "Swim"]);
    assert.deepEqual(shown, [family, work], "the part shows both linked");
  });

  test("Today lists today's events, each with its calendar's name and colour, an all-day one as such", async () => {
    const rows = await onDay(today, () => query("day", "events_shown"));
    assert.deepEqual(rows.map((row) => [row.title, row.all_day, row.calendar, row.colour]).sort(), [
      ["Fair", true, "Family", "teal"],
      ["Standup", false, "Work", "red"],
      ["Swim", false, "Family", "teal"]
    ]);
  });

  test("an event's page names its calendar and where it's kept", async () => {
    const swim = (await all("events")).find((event) => event.title === "Swim");
    assert.deepEqual(await query("event", "calendar", { id: swim.id }), [{ id: family, name: "Family", provider: "Google", linked: true, words: "Family · Google Calendar" }]);
  });

  test("Change sends Google the same moments the event has, then changes it here", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed here and in Google Calendar." }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "google-calendar",
      action: "change_calendar_event",
      input: { eventId: externalId, calendarId: "family@group", timezone: "UTC", title: "Dentist at 4", start: "2030-03-04T16:00:00Z", end: "2030-03-04T16:30:00Z", description: "Bring the forms" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: true });
  });

  test("Change of an Outlook calendar's event changes it in Outlook first", async () => {
    const { event, externalId } = await anEvent({ calendar: work });
    stand.next = "done";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed here and in Outlook Calendar." }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "outlook",
      action: "change_calendar_event",
      input: { eventId: externalId, calendarId: "cal-1", timezone: "UTC", title: "Dentist at 4", start: "2030-03-04T16:00:00Z", end: "2030-03-04T16:30:00Z", description: "Bring the forms" },
      account: "pat@work.example",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
  });

  test("when Google refuses a change, nothing changes here and the person reads why", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "That event was deleted";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar didn't take the change, so nothing changed: That event was deleted.", keepDialog: true },
      confirms: []
    });
    assert.equal(stand.calls.length, 1);
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  test("a change waiting for the person's yes in Google changes nothing here yet", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "waiting";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar is waiting for your yes, so nothing has changed here yet: it shows here once it has it.", keepDialog: true },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  test("Change of an event of the home's own changes it here and asks nothing of Google", async () => {
    const { event } = await anEvent({ linked: false });
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed." }, confirms: [] });
    assert.deepEqual(stand.calls, []);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
  });

  test("Remove deletes a linked event in Google first, then cancels it here, unlinks it and goes back to the month", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), { result: { notify: "Removed.", go: { screen: "month" } }, confirms: [] });
    assert.deepEqual(stand.calls, [{
      app: "google-calendar",
      action: "delete_calendar_event",
      input: { eventId: externalId, calendarId: "family@group", timezone: "UTC" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, status: "Cancelled" });
    assert.deepEqual(await linkNow(link.id), { externalId: null, changedHere: true }, "no longer linked");
  });

  test("when Google refuses a removal, the event stays and the person reads why", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "Not allowed";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar didn't remove it, so it's still here: Not allowed.", keepDialog: true },
      confirms: []
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  test("a removal waiting for the person's yes in Google leaves the event here", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "waiting";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar is waiting for your yes, so it's still here: it goes once it has been removed there.", keepDialog: true },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId, changedHere: false });
  });

  // Write-through (D-253): a change made anywhere goes to the event's calendar first, as the person who linked it.
  test("a person's change to a linked event in a form or the Data tab goes to Google Calendar first", async () => {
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

  test("a whole record saved from the Data tab sends Google only what changed, and nothing when its calendar's fields are as they were", async () => {
    const { event } = await anEvent();
    stand.next = "done";
    stand.calls.length = 0;
    // The record dialog sends every field by its id, the status as it was among them.
    const fields = tables.find((table) => table.key === "events").fields;
    const whole = (values) => Object.fromEntries(fields.filter((field) => Object.hasOwn(values, field.key)).map((field) => [field.id, values[field.key]]));
    await gate.update(ctx, "events", event.id, whole(DENTIST));
    assert.deepEqual(stand.calls, [], "nothing Google keeps changed, so nothing is asked of it");
    // The same moments written another way (a form's own, another time zone's) are the same moments.
    await gate.update(ctx, "events", event.id, whole({ ...DENTIST, starts: "2030-03-04T15:00:00Z", ends: "2030-03-04T16:30:00+01:00" }));
    assert.deepEqual(stand.calls, [], "the moments it has, written another way, change nothing Google keeps");
    await gate.update(ctx, "events", event.id, whole({ ...DENTIST, title: "Dentist (moved)" }));
    assert.deepEqual(stand.calls.map(({ action, input }) => [action, input.title, input.start]), [["change_calendar_event", "Dentist (moved)", "2030-03-04T15:00:00Z"]]);
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, title: "Dentist (moved)" });
  });

  test("a member who may only read the home's events can't change a linked one: refused before Google is asked", async () => {
    const { event } = await anEvent();
    await home.apps.registry.chooseAccess(ctx.actor, "events", { read: "everyone", change: "managers" }, home.options);
    const kid = await asMember(home, cleanup, "Kid");
    stand.next = "done";
    stand.calls.length = 0;
    try {
      await assert.rejects(gate.update(kid, "events", event.id, { title: "Kid's dentist" }), { statusCode: 403, code: "apps_table_private" });
      await assert.rejects(gate.markObsolete(kid, "events", event.id), { statusCode: 403, code: "apps_table_private" });
      assert.deepEqual(stand.calls, [], "Google was never asked");
      assert.deepEqual(await eventNow(event.id), DENTIST);
    } finally {
      await home.apps.registry.chooseAccess(ctx.actor, "events", { read: "everyone", change: "everyone" }, home.options);
    }
  });

  test("a member who may change events but not read the calendars' own tables is held to the lock, never refused for those tables", async () => {
    const { event } = await anEvent();
    const { event: own } = await anEvent({ linked: false });
    const titleId = tables.find((table) => table.key === "events").fields.find((field) => field.key === "title").id;
    const access = (read) => Promise.all(["calendar_events", "calendars"].map((key) => home.apps.registry.chooseAccess(ctx.actor, key, { read, change: read }, home.options)));
    await access("managers");
    const ana = await asMember(home, cleanup, "Ana");
    try {
      await assert.rejects(gate.changeRecords(ana, "events", [{ id: event.id, values: { [titleId]: "Ana's dentist" } }]), { statusCode: 409, code: "apps_layer_locked" });
      await gate.changeRecords(ana, "events", [{ id: own.id, values: { [titleId]: "Ana's own" } }]);
      assert.deepEqual([(await eventNow(event.id)).title, (await eventNow(own.id)).title], ["Dentist", "Ana's own"]);
    } finally {
      await access("everyone");
    }
  });

  test("a member who may change events but not read the calendars' own tables gets the lock's refusal from a form too, never a 403", async () => {
    const { event } = await anEvent();
    const access = (read) => Promise.all(["calendar_events", "calendars"].map((key) => home.apps.registry.chooseAccess(ctx.actor, key, { read, change: read }, home.options)));
    await access("managers");
    const bo = await asMember(home, cleanup, "Bo");
    stand.calls.length = 0;
    try {
      await assert.rejects(gate.update(bo, "events", event.id, { title: "Bo's dentist" }), { statusCode: 409, code: "apps_layer_locked" });
      assert.deepEqual([stand.calls, (await eventNow(event.id)).title], [[], "Dentist"]);
    } finally {
      await access("everyone");
    }
  });

  // What links a calendar, or an event to one, is kept as the layer's fields: removed or renamed, a field of the same
  // name added after would be one the lock doesn't read, and a member could set who the layer acts as (the security pass).
  test("what links a calendar or an event to one can't be removed or renamed, by a member or an owner", async () => {
    const bo = await asMember(home, cleanup, "Fay");
    const fieldOf = (tableKey, key) => tables.find((table) => table.key === tableKey).fields.find((field) => field.key === key);
    for (const [tableKey, key, label] of [["calendars", "provider", "Kept in"], ["calendars", "linked_by", "Linked by"], ["calendars", "page_cursor", "Page position"], ["calendar_events", "external_id", "Id in its calendar"]]) {
      const words = `${label} is kept by the calendar layer, so it can't be removed or renamed.`;
      await assert.rejects(apps.removeField(bo.actor, fieldOf(tableKey, key).id, bo.options), { statusCode: 409, code: "apps_field_layer_kept", message: words }, key);
      await assert.rejects(home.apps.registry.renameField(ctx.actor, fieldOf(tableKey, key).id, { key: `${key}_old` }, home.options), {
        statusCode: 409, code: "apps_field_layer_kept", message: words
      }, key);
    }
  });

  // Where a linked calendar's reading stands and its notices' channel go to its provider as the linker; for Outlook they
  // are Graph addresses, which set by hand would read the linker's other calendars into the home (the security pass).
  test("a linked calendar's place in reading it and its notices' channel change only through the layer, from a form too", async () => {
    const bo = await asMember(home, cleanup, "Dee");
    for (const values of [{ page_cursor: "/events" }, { cursor: "m11~/calendars/private/calendarView/delta" }, { channel_id: "another" }, { channel_resource: "x" }]) {
      await assert.rejects(gate.update(bo, "calendars", family, values), {
        statusCode: 409,
        code: "apps_layer_locked",
        message: "This calendar is linked to Google Calendar: it's linked, unlinked and kept by the calendar layer (a Calendars part, or ask Planner), " +
          "so its account, its id there, who linked it and its events' links aren't changed by hand."
      }, JSON.stringify(values));
    }
  });

  // What links a calendar is the layer's (the review, 5 Dec 2026): who linked it is whose account the layer reads and
  // writes as, so no one may set it, or its account, id or provider, by hand.
  test("a linked calendar's account, id, provider and linker change only through the layer; its name and colour freely", async () => {
    const bo = await asMember(home, cleanup, "Cy");
    for (const values of [{ linked_by: bo.actor.id }, { account: "boss@example.com" }, { external_id: "boss-private@group" }, { provider: "Outlook" }]) {
      await assert.rejects(gate.update(bo, "calendars", family, values), {
        statusCode: 409,
        code: "apps_layer_locked",
        message: "This calendar is linked to Google Calendar: it's linked, unlinked and kept by the calendar layer (a Calendars part, or ask Planner), " +
          "so its account, its id there, who linked it and its events' links aren't changed by hand."
      }, JSON.stringify(values));
    }
    await assert.rejects(gate.update(ctx, "calendars", family, { account: "pat+other@example.com" }), { statusCode: 409, code: "apps_layer_locked" }, "an owner neither");
    await assert.rejects(gate.markObsolete(bo, "calendars", family), { statusCode: 409, code: "apps_layer_locked" });
    await assert.rejects(gate.create(bo, "calendars", { name: "Boss", provider: "Google", account: "boss@example.com", external_id: "boss@group", linked_by: home.userId }), {
      statusCode: 409, code: "apps_layer_locked"
    }, "nor made linked");
    const { event } = await anEvent({ linked: false });
    await assert.rejects(gate.create(bo, "calendar_events", { event: event.id, calendar: family, external_id: "g-stolen" }), { statusCode: 409, code: "apps_layer_locked" }, "nor an event linked by hand");
    await gate.update(bo, "calendars", family, { name: "Family (ours)", colour: "#9fe1e8" });
    await gate.update(bo, "calendars", family, { name: "Family", colour: "#9fe1e7" });
    const ours = await gate.create(bo, "calendars", { name: "Ours", provider: "This app" });
    assert.equal((await read("calendars", ours.id)).provider, "This app", "a calendar kept in the app is anyone's to make");
  });

  test("a new event is checked by the gate before it goes to Google: a moment that isn't one, or no title, is a 400, and Google never asked", async () => {
    assert.deepEqual(await part("newEvents", { id: family }), { newEvents: family });
    stand.next = "done";
    stand.calls.length = 0;
    try {
      await assert.rejects(gate.create(ctx, "events", { title: "Gym", starts: "next Tuesday-ish" }), {
        statusCode: 400, code: "apps_value_datetime_invalid", message: "Starts: must be a date and time like 2026-11-24T09:30:00Z."
      });
      await assert.rejects(gate.create(ctx, "events", { starts: "2030-03-05T15:00:00.000Z" }), { statusCode: 400, code: "apps_field_required", message: "Title is required." });
      assert.deepEqual(stand.calls, []);
    } finally {
      await part("newEvents", { id: "" });
    }
  });

  test("a new event waits for no sync: while one holds the chosen calendar, it's refused in words and Google never asked", async () => {
    assert.deepEqual(await part("newEvents", { id: family }), { newEvents: family });
    const held = () => home.knex("layer_links").where({ workspace_id: home.workspaceId, kind: "calendars", record_id: family });
    await held().update({ lease_until: home.knex.raw("now() + interval '5 minutes'"), lease_token: "another sync" });
    stand.calls.length = 0;
    try {
      await assert.rejects(gate.create(ctx, "events", { title: "Gym", starts: "2030-03-05T15:00:00.000Z" }), {
        statusCode: 409, code: "apps_layer_busy", message: "Google Calendar is being brought up to date: try again in a moment."
      });
      assert.deepEqual(stand.calls, []);
    } finally {
      await held().update({ lease_until: null, lease_token: null });
      await part("newEvents", { id: "" });
    }
  });

  test("when Google refuses a form's change, nothing changes here and the person reads why", async () => {
    const { event } = await anEvent();
    stand.next = "That event was deleted";
    await assert.rejects(gate.update(ctx, "events", event.id, { title: "Dentist (moved)" }), {
      statusCode: 422, code: "apps_layer_refused", message: "Google Calendar didn't take the change, so nothing changed: That event was deleted."
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  test("a bot's change to a linked event waits for the person's yes, and changes nothing here yet", async () => {
    const { event } = await anEvent();
    stand.next = "waiting";
    stand.calls.length = 0;
    const bot = home.ctx({ type: "bot", id: "77", name: "Planner" }, { kind: "bot" });
    await assert.rejects(gate.update(bot, "events", event.id, { title: "Dentist (moved)" }), {
      statusCode: 409, code: "apps_layer_waiting", message: "Google Calendar is waiting for your yes, so nothing has changed here yet: it shows here once it has it."
    });
    assert.equal(stand.calls[0].input.personAsked, false, "a bot's change is not the person's own");
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  test("putting a linked event away removes it in Google Calendar first", async () => {
    const { event, link, externalId } = await anEvent();
    stand.next = "done";
    stand.calls.length = 0;
    await gate.markObsolete(ctx, "events", event.id);
    assert.deepEqual(stand.calls.map(({ action, input }) => [action, input.eventId]), [["delete_calendar_event", externalId]]);
    assert.deepEqual(await linkNow(link.id), { externalId: null, changedHere: true });
    assert.equal((await gate.get(ctx, "events", event.id)).obsolete, true);
  });

  test("putting linked events away many at once removes each in Google Calendar first", async () => {
    const [first, second] = [await anEvent(), await anEvent()];
    stand.next = "done";
    stand.calls.length = 0;
    await gate.markObsoleteMany(ctx, "events", [first.event.id, second.event.id]);
    assert.deepEqual(stand.calls.map(({ action, input }) => [action, input.eventId]), [["delete_calendar_event", first.externalId], ["delete_calendar_event", second.externalId]]);
    assert.deepEqual([await linkNow(first.link.id), await linkNow(second.link.id)], [{ externalId: null, changedHere: true }, { externalId: null, changedHere: true }]);
    assert.deepEqual([(await gate.get(ctx, "events", first.event.id)).obsolete, (await gate.get(ctx, "events", second.event.id)).obsolete], [true, true]);
  });

  test("a new event made anywhere goes to the calendar chosen for new events first, and links to it", async () => {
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
    await assert.rejects(gate.create(ctx, "events", { title: "Gym", starts: "2030-03-05T15:00:00.000Z" }), {
      statusCode: 422, code: "apps_layer_refused", message: "Google Calendar didn't take the new event, so nothing was added: Calendar is read-only."
    });
    assert.equal((await all("events")).length, before, "refused there, nothing added here");
    stand.next = "done";
    assert.deepEqual(await part("newEvents", { id: "" }), { newEvents: null });
  });

  test("a linked event's status changes only by cancelling it", async () => {
    const { event } = await anEvent();
    await assert.rejects(gate.update(ctx, "events", event.id, { status: "Planned" }), {
      statusCode: 409, code: "apps_layer_locked", message: "This event is in its own calendar: cancel it there, or remove it here, and both change."
    });
  });

  test("a bulk change (a bot's sheet of changes) to a linked event's details is refused, of every provider", async () => {
    const fieldId = (key) => tables.find((table) => table.key === "events").fields.find((entry) => entry.key === key).id;
    const retitled = (event) => [{ id: event.id, values: { [fieldId("title")]: "Dentist at 4" } }];
    const { event } = await anEvent();
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(event)), {
      statusCode: 409,
      code: "apps_layer_locked",
      message: "This event is in Google Calendar: change it with Change on its page in the Calendar app (or ask Planner), so Google Calendar changes too."
    });
    await assert.rejects(gate.changeRecords(ctx, "events", [{ id: event.id, obsolete: true }]), {
      statusCode: 409,
      code: "apps_layer_locked",
      message: "This event is in Google Calendar: change it with Change on its page in the Calendar app (or ask Planner), so Google Calendar changes too."
    });
    assert.deepEqual(await eventNow(event.id), DENTIST, "nothing changed here, so it never drifts from Google");
    const club = await gate.create(asLayer, "calendars", { name: "Club", provider: "CalDAV", account: "pat at dav.example", external_id: "https://dav.example/cal/club/" });
    const { event: clubEvent } = await anEvent({ calendar: club.id });
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(clubEvent)), {
      statusCode: 409,
      message: "This event is in the CalDAV calendar: change it with Change on its page in the Calendar app (or ask Planner), so the CalDAV calendar changes too."
    });
    const feed = await gate.create(asLayer, "calendars", { name: "Holidays", provider: "Calendar feed", account: "Holidays", external_id: "https://feeds.example/holidays.ics" });
    const { event: holiday } = await anEvent({ calendar: feed.id });
    await assert.rejects(gate.changeRecords(ctx, "events", retitled(holiday)), {
      statusCode: 409,
      message: "This event comes from a calendar feed, which is read-only here: it changes where the feed is published."
    });
  });

  test("an event of the home's own changes freely in a form", async () => {
    const { event } = await anEvent({ linked: false });
    await gate.update(ctx, "events", event.id, { title: "Dentist at 4" });
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, title: "Dentist at 4" });
  });

  // Only the person who linked a calendar, or the home's owners and admins, unlink it or choose it for new events (the
  // person's rule, 6 Dec 2026); a member's part asks it by id and is refused, an admin's choice is made.
  test("a member's Calendars part can't unlink a calendar someone else linked, nor choose it for new events; an admin's can", async () => {
    const eve = await asMember(home, cleanup, "Eve");
    const asked = (role) => {
      const browser = home.browser({ member: { userId: eve.actor.id, workspace: home.workspace, role, permissions: role === "admin" ? ["workspace.settings.update"] : [] } });
      return (op, input) => browser("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/calendars`, { screen: "calendars", path: "content/0", op, input });
    };
    const words = "This calendar is linked to Google Calendar by someone else: only they, or the home's owners and admins, unlink it or " +
      "change whether the home's new events go to it.";
    for (const [op, input] of [["unlink", { id: family }], ["newEvents", { id: family }]]) {
      const answer = await asked("member")(op, input);
      assert.deepEqual([answer.status, answer.body.code, answer.body.error], [403, "apps_layer_not_yours", words], op);
    }
    assert.deepEqual([(await read("calendars", family)).provider, (await read("calendars", family)).new_events ?? false], ["Google", false]);
    assert.deepEqual((await asked("admin")("newEvents", { id: family })).body, { newEvents: family });
    assert.deepEqual((await asked("admin")("newEvents", { id: "" })).body, { newEvents: null });
  });

});

// The app keeps no calendar current itself (the templates review, 5 Dec; D-254): Google's notices come to the calendar's
// sealed address on the platform, and what no notice told comes at the platform's turn, every 15 minutes.
test("the app has no job keeping its calendars current: the platform's turn brings a linked one up to date", async (context) => {
  // A home of its own: the turn moves the Family calendar on and changes its events.
  const { stand, home, app, scripts, read, all, family } = await calendarWorld(cleanupStack(context), "calendar-layer-turn");
  const { scripts: kept } = await scripts.list(app.slug, { runs: 0 }, home.options);
  assert.deepEqual(kept.filter((script) => script.kind === "job").map((script) => script.key), [], "no job of the app's");
  stand.events["google-calendar"] = [{ id: "g-swim", etag: "2", title: "Swim at 4", start: now, end: now, cancelled: false, description: "" }];
  stand.syncToken = "t2";
  stand.asked.length = 0;
  const { resources, registry, gate: raw, systemContext } = appsParts(home, { context });
  const homes = { findById: async (id) => ({ ownerUserId: String((await home.knex("workspaces").where({ id }).first()).owner_user_id) }) };
  const schedule = createLayerSchedule({ resources, gate: raw, registry, connected: () => stand, systemContext, homes, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal-seal-seal-seal-seal", base: () => "https://copy.test" } });
  await schedule.nudge(home.workspaceId, "calendars", family);
  await earlierTransactionsEnded(home.knex);
  await schedule.runDue();
  assert.deepEqual(stand.asked.filter((entry) => entry.action === "changes").map((entry) => [entry.app, entry.calendarId, entry.syncToken]), [
    ["google-calendar", "family@group", "t1"]
  ]);
  assert.equal((await read("calendars", family)).cursor, "t2");
  assert.deepEqual((await all("events")).filter((event) => event.title.startsWith("Swim")).map((event) => event.title), ["Swim at 4"]);
});

test("unlinking a calendar keeps its events, which then change freely as the home's own", async (context) => {
  // A home of its own: its Family calendar is unlinked for good.
  const { ctx, gate, part, read, all, eventNow, query, family } = await calendarWorld(cleanupStack(context), "calendar-layer-unlink");
  assert.equal(await part("unlink", { id: family }), true);
  const calendar = await read("calendars", family);
  assert.deepEqual([calendar.provider, calendar.channel_id ?? null], ["This app", null]);
  const swim = (await all("events")).find((event) => event.title === "Swim");
  await gate.update(ctx, "events", swim.id, { title: "Swim, ours now" });
  assert.equal((await eventNow(swim.id)).title, "Swim, ours now");
  assert.deepEqual(await query("event", "calendar", { id: swim.id }), [{ id: family, name: "Family", provider: "This app", linked: false, words: "Family · kept in this app" }]);
});

// Existing homes (D-169): an app made from the Calendar as it was, before the calendar layer, takes the new version. Its
// calendars move to the home's shared calendars and its events' links to calendar_events, so nothing is linked twice
// and a linked event still changes in Google first; each calendar keeps its sync position, and its live changes are
// asked for again at the platform's next turn (no end kept), which first stops the old channel it keeps.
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
  // Its scripts are the new version's alone (the templates review, 5 Dec): the old ones the template dropped go with the
  // update (its own sync, channel renewals, Google's notices, the rule and the link buttons), so nothing syncs the old
  // calendars beside the layer, and no job of the app's at all: the platform keeps the calendars moved over current (D-254).
  const { scripts: kept } = await home.apps.scripts.list(app.slug, { runs: 0 }, home.options);
  assert.deepEqual(kept.map((script) => [script.key, script.live, script.draft ?? null]), [
    ["change_event", true, null], ["event_calendar", true, null], ["events_shown", true, null], ["remove_event", true, null]
  ]);
  assert.equal((await home.apps.apps.get(app.slug, {}, home.options)).app.forked, false, "dropping them doesn't fork it");
  const tables = await home.apps.registry.loadTables(home.options);
  const byKey = (key, record) => Object.fromEntries(tables.find((table) => table.key === key).fields.map((field) => [field.key, record[field.id] ?? null]));
  const after = await records(["events", "calendars", "calendar_events"]);
  // Every event exactly as it was, with the new All day field (the update adds it) empty: no record is rewritten, and the
  // calendar layer says all day as it next reads an event in (the quality pass, 6 Dec).
  const allDay = tables.find((table) => table.key === "events").fields.find((field) => field.key === "all_day").id;
  assert.deepEqual(after.events.map((event) => event[allDay] ?? null), before.events.map(() => null));
  assert.deepEqual(after.events.map(({ [allDay]: _allDay, ...event }) => event), before.events, "every event exactly as it was");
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
  // The connected apps' stand-in throws a plain error, which is no worded refusal, so the layer says the fixed sentence
  // and never the error's own words (D-140, amended 2026-12-23).
  await assert.rejects(gate.update(ctx, "events", swim.id, { title: "Swim at 9" }), {
    statusCode: 422,
    code: "apps_layer_refused",
    message: "Google Calendar didn't take the change, so nothing changed: the server couldn't do this just now, so try again later."
  }, "asked as the person changing it, the old Calendar having kept no one who linked it, and no Google here to take it");
  await gate.update(ctx, "events", lunch.id, { title: "Long lunch" });
  // A calendar is linked, so Month no longer asks to bring calendars in.
  const linked = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "month", query: "linked" });
  assert.deepEqual(linked.totals.map((group) => [group.key, group.count]), [["Google", 1]]);
});

// The old Calendar kept each calendar's channel secret (the token Google sends back with each live notice) and its sync
// positions in its own table, which the home's members, its bot and other apps read: the update's upgrade
// old-calendars-secrets empties them there, after calendar-layer moved what's needed, in every old calendar, put away
// too; their history says they were emptied, never what they held.
const SECRETS = ["channel_token", "sync_token", "page_token"];
/** An old Calendar's calendar as its releases stored it, and one put away, in the home of `old` (oldTemplateApp). */
async function oldCalendarsWithSecrets({ home, ctx }) {
  const { gate } = home.apps;
  const family = await gate.create(ctx, "cal_calendars", {
    name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group", sync_token: "t9", page_token: "p2", events_in: 2,
    channel_id: "ch-old", channel_token: "old-secret", channel_resource: "res-9", channel_ends: "2030-03-10T00:00:00.000Z", synced: "2030-03-04T09:00:00.000Z"
  });
  const gone = await gate.create(ctx, "cal_calendars", { name: "Gone", source: "Google", sync_token: "t1", channel_token: "gone-secret" });
  await gate.markObsolete(ctx, "cal_calendars", gone.id);
  return [String(family.id), String(gone.id)];
}
/** The old calendars' secrets and names, put away ones too, as the home's table holds them (by field key), in id order. */
async function oldSecrets({ home, ctx, knex }) {
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "cal_calendars");
  const { records } = await home.apps.gate.read(ctx, "cal_calendars", { page: { size: 10, number: 1 }, includeObsolete: true });
  const idOf = (key) => table.fields.find((field) => field.key === key).id;
  const values = records.sort((a, b) => Number(a.id) - Number(b.id)).map((record) => [record[idOf("name")], ...SECRETS.map((key) => record[idOf(key)] ?? null)]);
  const audits = await knex("audit_events").where({ workspace_id: home.workspaceId, table_id: table.id, action: "update" }).orderBy("id").select("record_id", "changes", "via");
  const byRecord = audits.map((audit) => [String(audit.record_id), audit.changes, audit.via?.upgrade]).sort((a, b) => Number(a[0]) - Number(b[0]));
  return { values, audits: byRecord, ids: SECRETS.map(idOf) };
}

test("an old Calendar's update empties its old calendars' channel secrets and sync positions, put away ones too, keeping no value in their history", async (context) => {
  const old = await oldTemplateApp(context, { key: "calendar", slug: "calendar-secrets", before: BEFORE });
  const [family, gone] = await oldCalendarsWithSecrets(old);
  assert.deepEqual(await old.takeUpdate(), { updated: true, forked: false });
  const { values, audits, ids } = await oldSecrets(old);
  assert.deepEqual(values, [["Family", null, null, null], ["Gone", null, null, null]]);
  const emptied = Object.fromEntries(ids.map((id) => [id, [null, null]]));
  assert.deepEqual(audits.filter(([, , upgrade]) => upgrade === "old-calendars-secrets"), [[family, emptied, "old-calendars-secrets"], [gone, emptied, "old-calendars-secrets"]]);
});

/**
 * The old calendars' history entries that name a secret (put away ones' too), by action, then record: each as its record,
 * action, and its name and secrets' changes (by field key).
 */
async function secretHistory({ home, knex }) {
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "cal_calendars");
  const idOf = (key) => table.fields.find((field) => field.key === key).id;
  const keys = ["name", ...SECRETS];
  const entries = await knex("audit_events").where({ workspace_id: home.workspaceId, table_id: table.id }).orderBy("id").select("record_id", "action", "changes");
  return entries
    .filter((entry) => SECRETS.some((key) => entry.changes[idOf(key)] !== undefined))
    .map((entry) => [String(entry.record_id), entry.action, Object.fromEntries(keys.filter((key) => entry.changes[idOf(key)] !== undefined).map((key) => [key, entry.changes[idOf(key)]]))])
    .sort((one, other) => one[1].localeCompare(other[1]) || Number(one[0]) - Number(other[0]));
}

// What the old Calendar's releases wrote to those fields stayed in the records' history, which the home's people read in a
// record's Activity: the clear blanks them there too, each entry still saying the field changed, never what it held, and
// every other change kept (a home that takes the update after the release's one-off history migration ran).
test("an old Calendar's update blanks its old calendars' channel secrets and sync positions in their history, keeping the entries", async (context) => {
  const old = await oldTemplateApp(context, { key: "calendar", slug: "calendar-secrets-history", before: BEFORE });
  const [family, gone] = await oldCalendarsWithSecrets(old);
  assert.deepEqual(await secretHistory(old), [
    [family, "create", { name: [null, "Family"], channel_token: [null, "old-secret"], sync_token: [null, "t9"], page_token: [null, "p2"] }],
    [gone, "create", { name: [null, "Gone"], channel_token: [null, "gone-secret"], sync_token: [null, "t1"] }]
  ]);
  assert.deepEqual(await old.takeUpdate(), { updated: true, forked: false });
  const emptied = { channel_token: [null, null], sync_token: [null, null], page_token: [null, null] };
  assert.deepEqual(await secretHistory(old), [
    [family, "create", { name: [null, "Family"], ...emptied }],
    [gone, "create", { name: [null, "Gone"], channel_token: [null, null], sync_token: [null, null] }],
    [family, "update", emptied],
    [gone, "update", emptied]
  ]);
});

// A home whose Calendar already took the calendar-layer upgrade, before the template emptied the secrets, still holds them:
// its next update empties them.
test("a Calendar that already moved to the home's calendars has its old calendars' secrets emptied by its next update", async (context) => {
  const index = TEMPLATES.findIndex((template) => template.key === "calendar");
  const now = TEMPLATES[index];
  const old = await oldTemplateApp(context, { key: "calendar", slug: "calendar-secrets-later", before: BEFORE });
  await oldCalendarsWithSecrets(old);
  // The template as it was released with calendar-layer, before it emptied the secrets.
  TEMPLATES[index] = { ...now, upgrades: now.upgrades.filter((upgrade) => upgrade.id !== "old-calendars-secrets") };
  assert.deepEqual(await old.home.apps.takeTemplateUpdate(old.app.slug, old.ctx.actor, old.ctx.options), { updated: true, forked: false });
  assert.deepEqual((await oldSecrets(old)).values, [["Family", "old-secret", "t9", "p2"], ["Gone", "gone-secret", "t1", null]], "kept by calendar-layer alone");
  assert.deepEqual(await old.takeUpdate(), { updated: true, forked: false });
  assert.deepEqual((await oldSecrets(old)).values, [["Family", null, null, null], ["Gone", null, null, null]]);
});

// A calendar the update moved from the old Calendar (upgrade calendar-layer) joins the platform's schedule by itself
// (D-254): the schedule looks at each home it found with an old Calendar (layer_homes, as the release's migration finds
// them), puts every linked calendar not on it yet on it, as whoever linked it, else as the home's owner (everything
// linked is the home's; the old Calendar kept no one), and its turn brings it up to date from the place it kept, with no
// app's job.
test("a calendar an old Calendar's update moved over goes on the platform's schedule as no one's: its turn asks for it to be linked again, using no account", async (context) => {
  const { home, ctx, takeUpdate, knex } = await oldTemplateApp(context, { key: "calendar", slug: "calendar-adopted", before: BEFORE });
  const { gate } = home.apps;
  // The old app's own calendars were any member's to edit, so the account and id a copy names are no one's word: the
  // platform keeps it on its schedule as no one's, and no account is used until someone links it (the person's rule,
  // 6 Dec 2026).
  await gate.create(ctx, "cal_calendars", { name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group", sync_token: "t9", events_in: 0 });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const asked = [];
  const google = { run: async (_call, request) => (asked.push(request), { error: "no account should be asked" }) };
  const { resources, registry, gate: raw, systemContext } = appsParts(home, { context });
  const homes = { findById: async (id) => ({ ownerUserId: String((await knex("workspaces").where({ id }).first()).owner_user_id) }) };
  const schedule = createLayerSchedule({ resources, gate: raw, registry, connected: () => google, systemContext, homes, homeZone: createHomeZone({ resources }), webhooks: { seal: () => "seal-seal-seal-seal-seal", base: () => "https://copy.test" } });
  // The home as the release's migration finds it: one with an old Calendar.
  await knex("layer_homes").insert({ workspace_id: home.workspaceId }).onConflict("workspace_id").ignore();
  await schedule.runDue();
  const link = await knex("layer_links").where({ workspace_id: home.workspaceId }).first();
  assert.deepEqual([link?.kind, link?.linked_by_user_id ?? null], ["calendars", null], "on the schedule, as no one's");
  assert.deepEqual(asked, []);
  const tables = await registry.loadTables(home.options);
  const fieldsOf = (key) => tables.find((table) => table.key === key).fields;
  const [calendar] = (await gate.read(ctx, "calendars", { page: { size: 5, number: 1 } })).records;
  const value = (key) => calendar[fieldsOf("calendars").find((field) => field.key === key).id];
  assert.deepEqual([value("problem"), value("live_problem")], [
    "Syncing with Google failed: no one is kept as the person who linked it: link it again. It's tried again every 15 minutes.",
    "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: no one is kept as the person who linked it: link it again."
  ], "what the Calendars part shows on its row");
  assert.equal((await gate.read(ctx, "events", { page: { size: 50, number: 1 } })).records.length, 0, "nothing read in");
});
