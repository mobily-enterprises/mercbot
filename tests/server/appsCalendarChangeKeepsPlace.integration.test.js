import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The Calendar app's Change sets an event's place only once the change went through (change_event, D-246): when the
// event's Google calendar refuses the change, the place stays as it was, as the rest of the event does. Google is a
// stand-in for the home's connected app, refusing every change as appConnected.js's `run` refuses one: it throws why.
test("Calendar's Change that Google refuses leaves the event's place as it was", async (context) => {
  const asked = [];
  const google = {
    usable: (id) => id === "google-calendar",
    choices: async () => [{ id: "google-calendar", name: "Google Calendar" }],
    actions: async () => [],
    guide: async () => "",
    runConfirmed: async () => "Done.",
    appBot: async () => null,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    async run(_call, request) {
      asked.push([request.app, request.action, request.input.eventId]);
      throw Object.assign(new Error("That event was deleted"), { code: "apps_connected_refused" });
    }
  };
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "calendar place test secret" });
  const home = await appsHome(cleanupStack(context), { slug: "calendar-refused-place", env, extras: { inputs: { "mercbot.app-connected": google } } });
  const ctx = await asOwner(home);
  const { gate, apps, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // An owner lets the app use the home's Google Calendar, in its Logic tab (D-136).
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const allowed = await owner("PUT", `/api/w/${home.workspace.slug}/apps/${app.slug}/connected-access`, { apps: ["google-calendar"] });
  assert.deepEqual([allowed.status, allowed.body], [200, { allowed: ["google-calendar"] }]);
  const appId = (await apps.find(app.slug, home.options)).id;
  // Linked calendars and their events' links are the layer's to keep (D-252), so they're made as it makes them.
  const asLayer = { ...ctx, layer: true };
  const family = await gate.create(asLayer, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", colour: "#9fe1e7" });
  const hall = await gate.create(ctx, "places", { name: "Town hall" });
  const park = await gate.create(ctx, "places", { name: "Park" });
  const choir = await gate.create(ctx, "events", { title: "Choir", starts: "2030-03-04T18:00:00.000Z", ends: "2030-03-04T19:00:00.000Z", status: "Confirmed", place: hall.id });
  await gate.create(asLayer, "calendar_events", { event: choir.id, calendar: family.id, external_id: "g-choir", changed_here: false });
  const placeField = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "events").fields.find((field) => field.key === "place").id;
  const placeNow = async () => {
    const value = (await gate.get(ctx, "events", choir.id))[placeField];
    return value && typeof value === "object" ? String(value.id) : value ?? null;
  };

  const answer = await scripts.runNamed("action", appId, "change_event", {
    id: String(choir.id), title: "Choir", starts: "2030-03-04T18:00:00.000Z", ends: "2030-03-04T19:00:00.000Z", notes: "", place: String(park.id)
  }, { kind: "button" }, null, home.options, { confirms: [] });
  assert.deepEqual(answer, { notify: "Google Calendar didn't take the change, so nothing changed: That event was deleted.", keepDialog: true });
  assert.deepEqual(asked, [["google-calendar", "change_calendar_event", "g-choir"]]);
  assert.equal(await placeNow(), String(hall.id));
});
