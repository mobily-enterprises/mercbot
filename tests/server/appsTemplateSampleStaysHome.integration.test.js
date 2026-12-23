import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A ready-made app's sample is made-up records to show the app at work (templates.md): it stays the home's own. In a home
// that chose a linked Google calendar for its new events (D-253), a form's new event goes there first; a sample's
// "Theo's football match" must never land in the person's real calendar. A stand-in answers for Google Calendar, as
// appsCalendarTemplate.integration.test.js's does, and records each change it's asked to make.
function googleCalendar() {
  const calls = [];
  return {
    calls,
    usable: (id) => id === "google-calendar",
    choices: async () => [{ id: "google-calendar", name: "Google Calendar" }],
    actions: async () => [],
    guide: async () => "",
    runConfirmed: async () => "Done.",
    appBot: async () => null,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    async run(_call, request, _mode, outcome) {
      const { app, action, input } = request;
      if (action.startsWith("calendar_info.")) {
        const sub = action.slice("calendar_info.".length);
        if (sub === "calendars") return { accounts: [{ account: "pat@example.com", calendars: [{ id: "family@group", name: "Family", access: "owner", colour: "#9fe1e7" }] }] };
        if (sub === "watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
        if (sub === "changes") return { expired: false, events: [], nextPageToken: "", syncToken: "t1" };
        return { stopped: true };
      }
      calls.push({ app, action, title: input.title });
      outcome.made.push(action);
      return { status: "done", result: { title: input.title, id: `g-${calls.length}`, etag: "n1" } };
    }
  };
}

test("a template's sample stays the home's own, never sent to the calendar chosen for new events", async (context) => {
  const google = googleCalendar();
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "sample stays home secret" });
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "sample-stays-home", env, extras: { inputs: { "mercbot.app-connected": google } } });
  const ctx = await asOwner(home);
  const { gate, apps } = home.apps;
  // The home's Calendar app links its Google calendar and chooses it for the home's new events.
  const { app } = await home.apps.installTemplate(ctx, "calendar");
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const allowed = await owner("PUT", `/api/w/${home.workspace.slug}/apps/${app.slug}/connected-access`, { apps: ["google-calendar"] });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  const part = async (op, input) => {
    const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/calendars`, { screen: "calendars", path: "content/0", op, input });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  const family = String((await part("link", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7" })).id);
  assert.deepEqual(await part("newEvents", { id: family }), { newEvents: family });

  const { skipped } = await home.apps.installTemplate(ctx, "family_calendar", { sample: true });
  assert.equal(skipped, 0);
  assert.deepEqual(google.calls, [], "Google Calendar was asked to make none of the sample");
  const title = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "events").fields.find((field) => field.key === "title").id;
  const titles = (await gate.read(ctx, "events")).records.map((record) => record[title]).sort();
  assert.deepEqual(titles, ["Grandma's birthday lunch", "School nativity play", "Theo's football match"], "the sample's three plans are the home's");
  assert.equal((await gate.read(ctx, "calendar_events")).records.length, 0, "none of them linked to a calendar");

  // A person's own new event still goes to Google first, as D-253 says.
  await gate.create(ctx, "events", { title: "Lap pool", starts: "2030-03-04T15:00:00.000Z", status: "Confirmed" });
  assert.deepEqual(google.calls.map((call) => [call.action, call.title]), [["add_calendar_event", "Lap pool"]]);
});
