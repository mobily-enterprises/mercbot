import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// School and activities, remade on the ready-made pieces: an app made from the old template (tables of what's to do and
// of everything) takes the new version with Has updates and keeps every item exactly as it was, each in its place: what's
// still to do soonest first, what's done apart, and everything with a date on the calendar.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/schoolTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old School takes the new one and keeps every item where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "school-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "school");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "school");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const trip = await gate.create(ctx, "school_items", { title: "Museum trip", child: "Maya", kind: "Trip", due: day(3), amount: 1200, done: false, notes: "Packed lunch" });
  await gate.create(ctx, "school_items", { title: "Maths sheet", child: "Theo", kind: "Homework", due: day(-1), done: false });
  await gate.create(ctx, "school_items", { title: "Swimming form", child: "Theo", kind: "Form to sign", due: day(-5), done: true });
  await gate.create(ctx, "school_items", { title: "Read a chapter", child: "Maya", kind: "Homework", due: day(10) });
  const before = (await gate.read(ctx, "school_items")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "school_items")).records, before, "every item exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.title);
  assert.deepEqual(await shown("todo", "school_items_shown"), ["Maths sheet", "Museum trip", "Read a chapter"]);
  assert.deepEqual(await shown("done", "school_items_shown"), ["Swimming form"]);
  assert.deepEqual((await shown("calendar", "school_items_shown")).sort(), ["Maths sheet", "Museum trip", "Read a chapter", "Swimming form"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "item", query: "school_items_record", params: { id: String(trip.id) } })).record;
  assert.deepEqual([page.title, page.child, page.kind, page.amount, page.notes], ["Museum trip", "Maya", "Trip", 1200, "Packed lunch"]);
});
