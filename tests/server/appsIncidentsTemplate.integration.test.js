import assert from "node:assert/strict";
import test from "node:test";
import { at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Health and safety incidents, remade on the ready-made pieces: an app made from the old template takes the new
// version with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("incidentsTemplateBefore.json");

test("an app on the old Health and safety incidents takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "incidents", slug: "incidents-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "incidents", { title: "Slip", happened: at(-1), description: "Wet floor", status: "Reported" });
  await gate.create(ctx, "incidents", { title: "Old", happened: at(-40), description: "Done", status: "Closed" });
  const before = await records(["incidents"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["incidents"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("incidents", "incidents_shown", "title"), ["Slip"]);
  assert.deepEqual(await shown("incidents", "incidents_shown_2", "title"), ["Old"]);
});
