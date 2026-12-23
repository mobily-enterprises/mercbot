import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, at, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Event sign-ups, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("eventSignupsTemplateBefore.json");

test("an app on the old Event sign-ups takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "event_signups", slug: "event-signups-update", before: BEFORE });
  const { gate } = home.apps;
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  await gate.create(ctx, "signups", { event: fair.id, name: "Ola", email: "ola@example.com", status: "Going", signed_up: day(-1) });
  const before = await records(["events", "signups"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Every record as it was, but for the confirmed event the upgrade "signups-open" opened (the next tests).
  const open = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "events").fields.find((field) => field.key === "signups_open").id;
  const after = await records(["events", "signups"]);
  assert.deepEqual(after.events.map((record) => record[open]), [true]);
  assert.deepEqual({ ...after, events: after.events.map(({ [open]: _opened, ...rest }) => rest) }, before, "every record exactly as it was");
  assert.deepEqual(await shown("events", "events_shown", "title"), ["Fair"]);
  assert.deepEqual(await shown("event", "signups_shown", "name", { id: String(fair.id) }), ["Ola"]);
});

// Its form's fixed presets are the app's to write, past the visitor fence (D-66, amended 2026-12-02): an app made before
// listed them in its visitor rules' write, so a visitor's request could set them; its update takes them out.
test("an app on the old Event sign-ups takes the update, and its visitors no longer write a sign-up's status or the day it was made", async (context) => {
  const { home, app, takeUpdate } = await oldTemplateApp(context, { key: "event_signups", slug: "signups-presets", before: BEFORE });
  const written = async () => (await home.apps.apps.get(app.slug, {}, home.options)).definition.public.tables.signups.write;
  const preset = ["status", "signed_up"];
  assert.deepEqual(preset.filter((name) => BEFORE.definition.public.tables.signups.write.includes(name)), preset, "the old one listed them");
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual((await written()).filter((name) => preset.includes(name)), []);
});

// An event added with no start yet (Starts isn't required) stays on Events, after the dated ones, until it has one: an
// order comparison leaves an empty date out (D-205), so neither `starts >= today()` nor Past's `starts < today()` showed it.
test("an event added with no start stays on Events, after the dated ones", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "event-signups-undated" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "event_signups");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  await gate.create(ctx, "events", { title: "Quiz night", status: "Planned" });
  await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  await gate.create(ctx, "events", { title: "Spring fair", starts: at(-30), status: "Done" });
  const shown = async (query) => (await runtime.query(ctx, { slug: app.slug, screen: "events", query })).records.map((row) => row.title);
  assert.deepEqual([await shown("events_shown"), await shown("events_shown_2")], [["Fair", "Quiz night"], ["Spring fair"]]);
});

// Confirmed alone put an event on the public page, and a linked calendar's sync brings every event in Confirmed: the
// update's upgrade "signups-open" opens sign-ups only for the confirmed events no calendar keeps (the review, 11 Dec
// 2026), so the home's own sign-up events stay public and its synced calendar leaves the page.
test("an app on the old Event sign-ups takes the update: its own confirmed events stay open for sign-ups, a synced one closes", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "event_signups", slug: "signups-open-update", before: BEFORE });
  const { gate, registry } = home.apps;
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  const launch = await gate.create(ctx, "events", { title: "Launch", starts: at(6), status: "Planned" });
  const dentist = await gate.create(ctx, "events", { title: "Dentist", starts: at(2), status: "Confirmed", notes: "Root canal" });
  // The home's calendar layer, as linking a calendar makes it: the calendar and the event's link to it are the layer's.
  await home.apps.catalog.ensureTable(ctx, "calendar_events");
  const family = await gate.create({ ...ctx, layer: true }, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group" });
  await gate.create({ ...ctx, layer: true }, "calendar_events", { event: dentist.id, calendar: family.id, external_id: "g-1" });

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const tables = await registry.loadTables(home.options);
  const open = tables.find((table) => table.key === "events").fields.find((field) => field.key === "signups_open").id;
  const opened = async (event) => (await gate.get(ctx, "events", event.id))[open] ?? null;
  assert.deepEqual([await opened(fair), await opened(launch), await opened(dentist)], [true, null, null]);
  const { definition } = await home.apps.apps.get(app.slug, {}, home.options);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = { actor: { type: "visitor", id: null, name: "Event sign-ups (public page)" }, via: { kind: "public" }, visitor, access: compile(definition, tables, visitor), options: home.job };
  assert.deepEqual((await gate.read(visitorCtx, "events")).records.map((record) => String(record.id)), [String(fair.id)]);
});

// A sign-up its lists show as going when it has no status (signup_status): one saved so (by a bot, the Data tab or an
// import) is marked Going as it's saved (the rule signup_going), so the event's Going counts it with its guests.
test("a sign-up saved with no status is going, and the event's Going counts it", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "event-signups-no-status" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "event_signups");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const status = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "signups").fields.find((field) => field.key === "status").id;
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  await gate.create(ctx, "signups", { event: fair.id, name: "Rosa", email: "rosa@example.com", status: "Going", guests: 7 });
  const sam = await gate.create(ctx, "signups", { event: fair.id, name: "Sam", email: "sam@example.com", guests: 8 });
  assert.equal((await gate.get(ctx, "signups", sam.id))[status], "Going");
  const { totals } = await runtime.query(ctx, { slug: app.slug, screen: "event", query: "count", params: { id: String(fair.id) } });
  assert.deepEqual(totals.map(({ key, count, total }) => ({ key, count, total })), [{ key: "Going", count: 2, total: 15 }]);
});

// Sign-ups saved with no status before the rule are marked Going by the update's upgrade "signups-going".
test("an app on the old Event sign-ups takes the update, and a sign-up with no status is marked Going", async (context) => {
  const { home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "event_signups", slug: "signups-going", before: BEFORE });
  const { gate } = home.apps;
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  const sam = await gate.create(ctx, "signups", { event: fair.id, name: "Sam", email: "sam@example.com", signed_up: day(-1) });
  const status = async () => (await gate.get(ctx, "signups", sam.id))[(await home.apps.registry.loadTables(home.options)).find((table) => table.key === "signups").fields.find((field) => field.key === "status").id] ?? null;
  assert.equal(await status(), null);
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.equal(await status(), "Going");
});

// An event saved with no status read as Planned on the old screens: the update's upgrade "events-planned" says so on the
// event itself, as the field's default does for a new one; one a status was given keeps it.
test("an app on the old Event sign-ups takes the update, and an event with no status is Planned", async (context) => {
  const { home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "event_signups", slug: "events-planned", before: BEFORE });
  const { gate } = home.apps;
  const quiz = await gate.create(ctx, "events", { title: "Quiz night", starts: at(5), status: null });
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(6), status: "Confirmed" });
  const statusField = async () => (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "events").fields.find((field) => field.key === "status").id;
  const statuses = async () => {
    const id = await statusField();
    return [(await gate.get(ctx, "events", quiz.id))[id] ?? null, (await gate.get(ctx, "events", fair.id))[id] ?? null];
  };
  assert.deepEqual(await statuses(), [null, "Confirmed"]);
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual(await statuses(), ["Planned", "Confirmed"]);
});
