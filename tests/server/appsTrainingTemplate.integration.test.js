import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Training records, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("trainingTemplateBefore.json");

test("an app on the old Training records takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "training", slug: "training-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const aid = await gate.create(ctx, "courses", { name: "First aid", kind: "Safety" });
  await gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: day(-1000), expires_on: day(20) });
  await gate.create(ctx, "training_records", { who: "Bo", course: aid.id, completed_on: day(-10), expires_on: day(1000) });
  const read = async () => Object.fromEntries(await Promise.all(["courses", "training_records"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("records", "training_records_shown", "who"), ["Ana", "Bo"]);
  assert.deepEqual(await shown("records", "training_records_shown_2", "who"), ["Ana"]);
  assert.deepEqual(await shown("course", "training_records_shown", "who", { id: String(aid.id) }), ["Ana", "Bo"]);
});

// Its records' search box finds what its label says (quality pass, 3 Dec 2026): a search looks in the list's title, so
// the title is the person's name (a text field), never the course, a link, whose search compared the link's id and found
// nothing.
test("Training's search box finds the records of the person typed", async (context) => {
  const { apps: home, ctx: ctxOf, knex, userId, workspaceId, options } = await appsHome(context, { slug: "training-search" });
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { app, errors } = await home.installTemplate(ctx, "training");
  assert.deepEqual(errors, []);
  await home.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  const aid = await home.gate.create(ctx, "courses", { name: "First aid" });
  const fire = await home.gate.create(ctx, "courses", { name: "Fire safety" });
  await home.gate.create(ctx, "training_records", { who: "Ana", course: aid.id, completed_on: "2026-11-01" });
  await home.gate.create(ctx, "training_records", { who: "Bo", course: fire.id, completed_on: "2026-11-02" });
  await home.gate.create(ctx, "training_records", { who: "Bo", course: aid.id, completed_on: "2026-11-03" });
  const label = (await home.apps.get(app.slug, {}, options)).definition.screens.records.content.find((part) => part.search)?.search;
  assert.equal(label, "Find someone");
  const searched = async (text) => (await home.runtime.query(ctx, { slug: app.slug, screen: "records", query: "training_records_shown", state: { training_records_search: text } })).records.map((row) => row.who);
  assert.deepEqual(await searched("an"), ["Ana"]);
  assert.deepEqual(await searched("BO"), ["Bo", "Bo"]);
});
