import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Family calendar, remade on the ready-made pieces: an app made from the old template (month and week calendars and a
// table of what's coming up) takes the new version with Has updates and keeps every plan exactly as it was, each in its
// place: the month without what's cancelled, and what's coming up soonest first, cancelled ones still there to see.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/familyCalendarTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Family calendar takes the new one and keeps every plan where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "family-cal-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "family_calendar");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "family_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const lunch = await gate.create(ctx, "events", { title: "Grandma's lunch", starts: at(5), ends: at(5.1), status: "Confirmed", notes: "Bring flowers" });
  await gate.create(ctx, "events", { title: "Swimming", starts: at(2), status: "Planned" });
  await gate.create(ctx, "events", { title: "Cinema", starts: at(3), status: "Cancelled" });
  await gate.create(ctx, "events", { title: "Football", starts: at(-10), status: "Done" });
  const before = (await gate.read(ctx, "events")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "events")).records, before, "every plan exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.title);
  assert.deepEqual((await shown("month", "events_shown")).sort(), ["Football", "Grandma's lunch", "Swimming"]);
  assert.deepEqual(await shown("upcoming", "events_shown"), ["Swimming", "Cinema", "Grandma's lunch"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "event", query: "events_record", params: { id: String(lunch.id) } })).record;
  assert.deepEqual([page.title, page.status, page.notes], ["Grandma's lunch", "Confirmed", "Bring flowers"]);
});
