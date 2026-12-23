import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asMember, asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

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
  assert.deepEqual(await shown("meeting", "meeting_actions_shown", "action", { id: String(team.id) }), ["Minutes", "Old"], "by when they're due, one with no due day last");
});

// My actions is the person's own: the open actions they own, never another member's, and none they've done.
test("My actions lists the person's own open actions, never another's", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "meetings-mine" });
  const pat = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(pat, "meetings");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(pat.actor, app.slug, { canManage: true }, home.options);
  const kim = await asMember(home, cleanup, "Kim");
  const { gate, runtime } = home.apps;
  const team = await gate.create(pat, "meetings", { title: "Team", held_on: day(-1) });
  for (const [action, owner, status] of [["Book the room", pat, "Open"], ["Send the minutes", kim, "Open"], ["Old one", pat, "Done"]]) {
    await gate.create(pat, "meeting_actions", { meeting: team.id, action, owner: owner.actor.id, status });
  }
  const mine = async (who) => (await runtime.query(who, { slug: app.slug, screen: "meetings", query: "meeting_actions_shown" })).records.map((row) => row.action);
  assert.deepEqual([await mine(pat), await mine(kim)], [["Book the room"], ["Send the minutes"]]);
});
