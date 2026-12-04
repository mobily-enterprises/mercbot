import assert from "node:assert/strict";
import test from "node:test";
import { at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Visitor sign-in, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("visitorLogTemplateBefore.json");

test("an app on the old Visitor sign-in takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "visitor_log", slug: "visitor-log-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "office_visits", { name: "Dan", visiting: "Ana", arrived: at(-0.1), status: "Here" });
  await gate.create(ctx, "office_visits", { name: "Eve", visiting: "Bo", arrived: at(-2), status: "Left" });
  const before = await records(["office_visits"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["office_visits"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("here", "office_visits_shown", "name"), ["Dan"]);
  assert.deepEqual(await shown("here", "office_visits_shown_2", "name"), ["Dan", "Eve"]);
});

// Its form's fixed presets are the app's to write, past the visitor fence (D-66, amended 2026-12-02): an app made before
// listed them in its visitor rules' write, so a visitor's request could set them; its update takes them out.
test("an app on the old Visitor sign-in takes the update, and its visitors no longer write a visit's status or when it arrived", async (context) => {
  const { home, app, takeUpdate } = await oldTemplateApp(context, { key: "visitor_log", slug: "visits-presets", before: BEFORE });
  const written = async () => (await home.apps.apps.get(app.slug, {}, home.options)).definition.public.tables.office_visits.write;
  const preset = ["arrived", "status"];
  assert.deepEqual(preset.filter((name) => BEFORE.definition.public.tables.office_visits.write.includes(name)), preset, "the old one listed them");
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual((await written()).filter((name) => preset.includes(name)), []);
});
