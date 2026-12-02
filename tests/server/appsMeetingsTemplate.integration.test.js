import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Meeting notes and actions, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("meetingsTemplateBefore.json");

test("an app on the old Meeting notes and actions takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "meetings", slug: "meetings-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const team = await gate.create(ctx, "meetings", { title: "Team", held_on: day(-3), kind: "Team" });
  await gate.create(ctx, "meeting_actions", { meeting: team.id, action: "Minutes", due: day(1), status: "Open" });
  await gate.create(ctx, "meeting_actions", { meeting: team.id, action: "Old", status: "Done" });
  const read = async () => Object.fromEntries(await Promise.all(["meetings", "meeting_actions"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("actions", "meeting_actions_shown", "action"), ["Minutes"]);
  assert.deepEqual((await shown("meeting", "meeting_actions_shown", "action", { id: String(team.id) })).sort(), ["Minutes", "Old"]);
});
