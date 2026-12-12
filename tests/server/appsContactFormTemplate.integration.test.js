import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Contact form, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("contactFormTemplateBefore.json");

test("an app on the old Contact form takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "contact_form", slug: "contact-form-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "enquiries", { name: "Rosa", email: "rosa@example.com", message: "Hello", status: "New", received: day(-1) });
  await gate.create(ctx, "enquiries", { name: "Old", email: "old@example.com", message: "Hi", status: "Answered", received: day(-9) });
  const before = await records(["enquiries"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["enquiries"]), before, "every record exactly as it was");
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

// Nobody was told of a new enquiry (the deep review, 12 Dec 2026): the Public form now tells the home's owners and admins
// of each one, as Appointments' booking page does (onSubmit, D-137), once an owner or admin switches notices on for the
// app. The bots' part (who manages the home, the notice itself) is a stand-in; the enquiry is kept as ever.
test("a visitor's enquiry on the Public form tells the home's owners and admins who wrote", async (context) => {
  // Today stands still: the app's daily count of notices is by the day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const notices = [];
  let home = null;
  const connected = {
    ...NO_CONNECTED_APPS,
    members: async () => [home.userId, "8"],
    managers: async () => [home.userId],
    notifyMembers: async (_call, notice) => notices.push(notice)
  };
  home = await appsHome(context, { slug: "contact-tells", extras: { inputs: { "mercbot.app-connected": connected } } });
  const ctx = await asOwner(home);
  const { apps, gate, registry, runtime, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "contact_form");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  await scripts.sending.choose(ctx.actor, await apps.find(app.slug, home.options), { notify: true }, home.options);
  const { definition } = await apps.get(app.slug, {}, home.options);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: "Contact form (public page)" }, visitor, access: compile(definition, await registry.loadTables(home.options), visitor) };
  const send = (name) => runtime.action(visitorCtx, { slug: app.slug, version: "live", screen: "contact", path: "content/1/buttons/0/do", values: { name, email: "rosa@example.com", message: "Do you deliver?" } });

  await send("Rosa");
  assert.deepEqual(notices, [{ userIds: [home.userId], text: "From Contact form: New enquiry from Rosa" }]);
  const fields = (await registry.loadTables(home.options)).find((table) => table.key === "enquiries").fields;
  const named = (record) => Object.fromEntries(fields.map((field) => [field.key, record[field.id] ?? null]));
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual((await gate.read(ctx, "enquiries")).records.map(named), [{ name: "Rosa", email: "rosa@example.com", message: "Do you deliver?", status: "New", received: today }], "the enquiry is kept");
  // A send costs the same with many enquiries in: the notice reads nothing of them.
  const second = await queriesDuring(home.knex, () => send("Sam"));
  for (let index = 0; index < 30; index += 1) await gate.create(ctx, "enquiries", { name: `Earlier ${index}`, email: "e@example.com", message: "Hi", status: "Answered", received: day(-1) });
  assert.equal(await queriesDuring(home.knex, () => send("Kim")), second, "the same with 30 more enquiries");
  assert.deepEqual(notices.map((notice) => notice.text), ["From Contact form: New enquiry from Rosa", "From Contact form: New enquiry from Sam", "From Contact form: New enquiry from Kim"]);
});
