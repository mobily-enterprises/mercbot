import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Event sign-ups, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("eventSignupsTemplateBefore.json");

test("an app on the old Event sign-ups takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "event_signups", slug: "event-signups-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const fair = await gate.create(ctx, "events", { title: "Fair", starts: at(5), status: "Confirmed" });
  await gate.create(ctx, "signups", { event: fair.id, name: "Ola", email: "ola@example.com", status: "Going", signed_up: day(-1) });
  const read = async () => Object.fromEntries(await Promise.all(["events", "signups"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("events", "events_shown", "title"), ["Fair"]);
  assert.deepEqual(await shown("event", "signups_shown", "name", { id: String(fair.id) }), ["Ola"]);
});
