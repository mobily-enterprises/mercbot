import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The Calendar app (D-214): a linked event changes in its Google calendar first, through the home's connected Google
// Calendar as the person pressing Change or Remove, and here only once Google took it; when Google refuses, or waits for
// the person's yes, nothing changes here and they read why. A rule refuses any other change to a linked event's details
// (a form, the Data tab, a bot's record tools), so the two never drift apart.

/**
 * The home's connected Google Calendar as apps' scripts reach it (mercbot.app-connected), answering as appConnected.js's
 * `run` does: a change made is `{ status: "done", result }`, one the person's approval rules ask about is kept for them
 * and answered `waiting_for_approval`, and a refusal throws its reason. `next` says how Google answers.
 */
function googleCalendar() {
  const calls = [];
  const google = {
    calls,
    next: "done",
    usable: (id) => id === "google-calendar",
    choices: async () => [{ id: "google-calendar", name: "Google Calendar" }],
    actions: async () => [],
    guide: async () => "",
    runConfirmed: async () => "Done.",
    appBot: async () => null,
    // calendar_info's sync calls (D-215), answered by their action: what changed, a channel opened, one stopped.
    info: {},
    async run(_call, request, mode, outcome) {
      calls.push({ action: request.action, input: request.input, account: request.account, mode });
      if (request.action === "calendar_info") return google.info[request.input.action];
      if (google.next === "waiting") {
        outcome.waiting.push({ actionId: request.action, args: { ...request.input, personAsked: true }, question: "Shall I change \"Dentist\"?" });
        return { status: "waiting_for_approval", note: "Nothing has been done yet: the person is asked to confirm it." };
      }
      if (google.next !== "done") throw Object.assign(new Error(google.next), { code: "apps_connected_refused" });
      outcome.made.push(request.action);
      return { status: "done", result: { title: request.input.title } };
    }
  };
  return google;
}

const DENTIST = { title: "Dentist", starts: "2030-03-04T15:00:00.000Z", ends: "2030-03-04T15:30:00.000Z", status: "Confirmed", notes: "Bring the forms" };
const MOVED = { title: "Dentist at 4", starts: "2030-03-04T16:00:00.000Z", ends: "2030-03-04T16:30:00.000Z", notes: "Bring the forms" };

test("the Calendar app changes a linked event in Google first", async (context) => {
  const google = googleCalendar();
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "calendar test secret" });
  const home = await appsHome(context, { slug: "calendar-google", env, extras: { inputs: { "mercbot.app-connected": google } } });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { gate, apps, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // An owner lets the app use the home's Google Calendar, in its Logic tab (D-136).
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const allowed = await owner("PUT", `/api/w/${home.workspace.slug}/apps/${app.slug}/connected-access`, { apps: ["google-calendar"] });
  assert.deepEqual([allowed.status, allowed.body], [200, { allowed: ["google-calendar"] }]);
  const appId = (await apps.find(app.slug, home.options)).id;
  const family = await gate.create(ctx, "cal_calendars", { name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group.calendar.google.com" });

  /** A new event of its own, linked to Google's g-<n> when `linked`. */
  let made = 0;
  async function anEvent({ linked = true } = {}) {
    const event = await gate.create(ctx, "events", DENTIST);
    const googleId = `g-${(made += 1)}`;
    const link = linked ? await gate.create(ctx, "cal_event_links", { event: event.id, calendar: family.id, external_id: googleId, changed_here: false }) : null;
    return { event, link, googleId };
  }
  const press = async (script, input) => {
    google.calls.length = 0;
    const out = { confirms: [] };
    const result = await scripts.runNamed("action", appId, script, input, { kind: "button" }, null, home.options, out);
    return { result, confirms: out.confirms.map((confirm) => confirm.question) };
  };
  // A record as the gate keeps it (by field id), read by its fields' keys.
  const tables = await home.apps.registry.loadTables(home.options);
  const read = async (key, id) => {
    const record = await gate.get(ctx, key, id);
    return Object.fromEntries(tables.find((table) => table.key === key).fields.map((field) => [field.key, record[field.id]]));
  };
  const eventNow = async (id) => {
    const { title, starts, ends, status, notes } = await read("events", id);
    return { title, starts, ends, status, notes };
  };
  const linkNow = async (id) => {
    const { external_id: externalId, changed_here: changedHere } = await read("cal_event_links", id);
    return { externalId, changedHere };
  };

  await context.test("Change sends Google the same moments the event has, then changes it here", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "done";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed here and in Google Calendar." }, confirms: [] });
    assert.deepEqual(google.calls, [{
      action: "change_calendar_event",
      input: { eventId: googleId, calendarId: "family@group.calendar.google.com", title: "Dentist at 4", start: "2030-03-04T16:00:00Z", end: "2030-03-04T16:30:00Z", description: "Bring the forms" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
    assert.deepEqual(await linkNow(link.id), { externalId: googleId, changedHere: true });
  });

  await context.test("when Google refuses a change, nothing changes here and the person reads why", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "That event was deleted";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar didn't take the change, so nothing changed: That event was deleted" },
      confirms: []
    });
    assert.equal(google.calls.length, 1);
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId: googleId, changedHere: false });
  });

  await context.test("a change waiting for the person's yes in Google changes nothing here yet", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "waiting";
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), {
      result: { notify: "Google Calendar is waiting for your yes to this change, so nothing has changed here yet: it shows here once Google has it." },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId: googleId, changedHere: false });
  });

  await context.test("Change of an event of the app's own changes it here and asks nothing of Google", async () => {
    const { event } = await anEvent({ linked: false });
    assert.deepEqual(await press("change_event", { id: String(event.id), ...MOVED }), { result: { notify: "Changed." }, confirms: [] });
    assert.deepEqual(google.calls, []);
    assert.deepEqual(await eventNow(event.id), { ...MOVED, status: "Confirmed" });
  });

  await context.test("Remove deletes a linked event in Google first, then cancels it here and unlinks it", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "done";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), { result: { notify: "Removed.", go: { screen: "month" } }, confirms: [] });
    assert.deepEqual(google.calls, [{
      action: "delete_calendar_event",
      input: { eventId: googleId, calendarId: "family@group.calendar.google.com" },
      account: "pat@example.com",
      mode: "button"
    }]);
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, status: "Cancelled" });
    assert.deepEqual(await linkNow(link.id), { externalId: null, changedHere: true }, "no longer linked");
  });

  await context.test("when Google refuses a removal, the event stays and the person reads why", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "Not allowed";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar didn't remove it, so it's still here: Not allowed" },
      confirms: []
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId: googleId, changedHere: false });
  });

  await context.test("a removal waiting for the person's yes in Google leaves the event here", async () => {
    const { event, link, googleId } = await anEvent();
    google.next = "waiting";
    assert.deepEqual(await press("remove_event", { id: String(event.id) }), {
      result: { notify: "Google Calendar is waiting for your yes to removing it, so it's still here: it goes once Google has removed it." },
      confirms: ["Shall I change \"Dentist\"?"]
    });
    assert.deepEqual(await eventNow(event.id), DENTIST);
    assert.deepEqual(await linkNow(link.id), { externalId: googleId, changedHere: false });
  });

  const REFUSAL = { code: "apps_rule_refused", message: "This event is in Google Calendar: change it with Change on its page in the Calendar app (or ask Planner), so Google changes too." };

  await context.test("a person's change to a linked event in a form or the Data tab is refused", async () => {
    const { event } = await anEvent();
    await assert.rejects(gate.update(ctx, "events", event.id, { starts: MOVED.starts }), REFUSAL);
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  await context.test("a bot's change to a linked event with its record tools is refused", async () => {
    const { event } = await anEvent();
    const bot = home.ctx({ type: "bot", id: "77", name: "Planner" }, { kind: "bot" });
    await assert.rejects(gate.update(bot, "events", event.id, { title: "Dentist (moved)" }), REFUSAL);
    assert.deepEqual(await eventNow(event.id), DENTIST);
  });

  await context.test("an event of the app's own changes freely in a form", async () => {
    const { event } = await anEvent({ linked: false });
    await gate.update(ctx, "events", event.id, { title: "Dentist at 4" });
    assert.deepEqual(await eventNow(event.id), { ...DENTIST, title: "Dentist at 4" });
  });

  // Keeping a Google calendar in sync (D-215): Link reads it in and has Google call the app's webhook, whose calls land in
  // Calendar news; Google's notices sync a calendar once a batch.
  const googleEvent = (n) => ({ id: `s-${n}`, etag: `"${n}"`, title: `Swim ${n}`, start: "2030-03-05T07:00:00Z", end: "2030-03-05T08:00:00Z", cancelled: false, description: "" });
  const aCalendar = (name) => gate.create(ctx, "cal_calendars", { name, source: "This app", account: "pat@example.com", external_id: `${name.toLowerCase()}@group.calendar.google.com` });

  await context.test("Link reads a Google calendar in and has Google send its changes to the app's webhook, which Calendar news takes", async () => {
    const swim = await aCalendar("Swim");
    google.info = { changes: { expired: false, events: [googleEvent(1), googleEvent(2)], syncToken: "t1", more: false }, watch: { channelId: "x", resourceId: "res-1", ends: "2030-03-12T00:00:00.000Z" } };
    const { result } = await press("link_calendar", { id: String(swim.id) });
    assert.deepEqual(result, { notify: "Linked: 2 events read in, and changes in Google come in as they happen." });
    // The channel first (an old one stopped, none here), then the first share of its events, 12 a page (D-217, D-219).
    const [watch, changes] = google.calls;
    assert.equal(watch.input.action, "watch");
    assert.deepEqual([google.calls.length, changes.input], [2, { action: "changes", calendarId: "swim@group.calendar.google.com", syncToken: "", pageToken: "", pageSize: 12 }]);
    const { address, channelId, channelToken } = watch.input;
    const linked = await read("cal_calendars", swim.id);
    assert.deepEqual([linked.source, linked.sync_token, linked.channel_id, linked.channel_token, linked.channel_resource], ["Google", "t1", channelId, channelToken, "res-1"]);
    // Google's notice to that address becomes a record of Calendar news.
    const token = address.split("/api/hooks/")[1];
    assert.match(address, /^https:\/\/copy\.test\/api\/hooks\/\d+\.[\w-]{43}$/u);
    const anyone = home.browser();
    assert.deepEqual(await anyone("POST", `/api/hooks/${token}`, null), { status: 202, body: { received: true }, location: null });
    const news = await gate.read(ctx, "cal_pushes", { page: { size: 10, number: 1 } });
    assert.equal(news.records.length, 1);
  });

  await context.test("Google's notices on one channel bring its calendar up to date once a batch", async () => {
    const gym = await aCalendar("Gym");
    await gate.update(ctx, "cal_calendars", gym.id, { source: "Google", sync_token: "t5", channel_id: "ch-gym", channel_token: "secret-gym" });
    google.info = { changes: { expired: false, events: [googleEvent(3)], syncToken: "t6", more: false } };
    const headers = JSON.stringify({ "x-goog-channel-id": "ch-gym", "x-goog-channel-token": "secret-gym", "x-goog-resource-state": "exists" });
    for (const n of [1, 2, 3]) await gate.create(ctx, "cal_pushes", { body: "", headers, received: `2030-03-05T07:0${n}:00.000Z` });
    google.calls.length = 0;
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: home.apps.watches.matchChanges });
    assert.deepEqual(google.calls.map((call) => call.input), [{ action: "changes", calendarId: "gym@group.calendar.google.com", syncToken: "t5", pageToken: "", pageSize: 50 }]);
    assert.equal((await read("cal_calendars", gym.id)).sync_token, "t6");
  });
});
