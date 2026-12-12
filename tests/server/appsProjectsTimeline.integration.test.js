import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Projects' Timeline: what's running and what ended in the last 30 days, never a cancelled project, read on 8 June 2026
// at noon.

test("Timeline keeps projects that ended in the last 30 days and never a cancelled one", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const { gate, ctx, shown } = await freshTemplateApp(context, "projects", "projects-timeline");
  const project = (name, starts, ends, status) => gate.create(ctx, "projects", { name, starts, ends, status });
  await project("Website", "2026-05-01", "2026-07-31", "Active");
  await project("Brochure", "2026-04-01", "2026-05-20", "Done");
  await project("Signage", "2026-04-02", "2026-05-09", "Done");
  await project("Old shop", "2026-03-01", "2026-05-08", "Done");
  await project("Podcast", "2026-05-02", "2026-07-01", "Cancelled");
  // Signage ended 30 days ago, Old shop 31.
  assert.deepEqual(await shown("timeline", "projects_shown", "name"), ["Brochure", "Signage", "Website"]);
});
