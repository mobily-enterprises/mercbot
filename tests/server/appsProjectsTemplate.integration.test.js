import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Projects, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates
// and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("projectsTemplateBefore.json");

test("an app on the old Projects takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "projects", slug: "projects-update", before: BEFORE });
  const { gate } = home.apps;
  const site = await gate.create(ctx, "projects", { name: "Website", starts: day(-30), ends: day(60), status: "Active", health: "Amber" });
  await gate.create(ctx, "projects", { name: "Old", starts: day(-300), ends: day(-200), status: "Done" });
  await gate.create(ctx, "project_milestones", { project: site.id, milestone: "Design", due: day(2), done: false });
  const before = await records(["projects", "project_milestones"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["projects", "project_milestones"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("projects", "projects_shown", "name"), ["Website"]);
  assert.deepEqual(await shown("projects", "projects_shown_2", "name"), ["Old"]);
  assert.deepEqual(await shown("milestones", "project_milestones_shown", "milestone"), ["Design"]);
});
