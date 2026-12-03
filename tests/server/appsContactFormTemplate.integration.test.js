import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Contact form, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("contactFormTemplateBefore.json");

test("an app on the old Contact form takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "contact_form", slug: "contact-form-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "enquiries", { name: "Rosa", email: "rosa@example.com", message: "Hello", status: "New", received: day(-1) });
  await gate.create(ctx, "enquiries", { name: "Old", email: "old@example.com", message: "Hi", status: "Answered", received: day(-9) });
  const read = async () => Object.fromEntries(await Promise.all(["enquiries"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("inbox", "enquiries_shown", "name"), ["Rosa"]);
  assert.deepEqual(await shown("inbox", "enquiries_shown_2", "name"), ["Old"]);
});

// Its form's fixed presets are the app's to write, past the visitor fence (D-66, amended 2026-12-02): an app made before
// listed them in its visitor rules' write, so a visitor's request could set them; its update takes them out.
test("an app on the old Contact form takes the update, and its visitors no longer write an enquiry's status or the day it came in", async (context) => {
  const { home, app, takeUpdate } = await oldTemplateApp(context, { key: "contact_form", slug: "contact-presets", before: BEFORE });
  const written = async () => (await home.apps.apps.get(app.slug, {}, home.options)).definition.public.tables.enquiries.write;
  const preset = ["status", "received"];
  assert.deepEqual(preset.filter((name) => BEFORE.definition.public.tables.enquiries.write.includes(name)), preset, "the old one listed them");
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual((await written()).filter((name) => preset.includes(name)), []);
});
