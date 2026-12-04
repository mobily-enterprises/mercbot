import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Meeting notes and actions, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("meetingsTemplateBefore.json");

test("an app on the old Meeting notes and actions takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "meetings", slug: "meetings-update", before: BEFORE });
  const { gate } = home.apps;
  const team = await gate.create(ctx, "meetings", { title: "Team", held_on: day(-3), kind: "Team" });
  await gate.create(ctx, "meeting_actions", { meeting: team.id, action: "Minutes", due: day(1), status: "Open" });
  await gate.create(ctx, "meeting_actions", { meeting: team.id, action: "Old", status: "Done" });
  const before = await records(["meetings", "meeting_actions"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["meetings", "meeting_actions"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("actions", "meeting_actions_shown", "action"), ["Minutes"]);
  assert.deepEqual((await shown("meeting", "meeting_actions_shown", "action", { id: String(team.id) })).sort(), ["Minutes", "Old"]);
});
