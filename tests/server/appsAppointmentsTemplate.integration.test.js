import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Appointments, with Bookings merged in: an app made from the old template (a week calendar, a table of what's coming up,
// a public request page anyone could send) takes the new version with Has updates and keeps every service and
// appointment exactly as they were, each in its place; and its visitors now sign in with their email and see only their
// own appointments, never setting one's status themselves.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/appointmentsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Appointments takes the new one, keeps its appointments, and lets visitors see only their own", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "appts-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "appointments");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "appointments");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const cut = await gate.create(ctx, "services", { name: "Trim", minutes: 30, price: 2500, bookable: true });
  const lena = await gate.create(ctx, "appointments", { name: "Lena", email: "lena@example.com", service: cut.id, starts: at(1), status: "Confirmed" });
  await gate.create(ctx, "appointments", { name: "Sam", email: "sam@example.com", service: cut.id, starts: at(2), status: "Requested" });
  await gate.create(ctx, "appointments", { name: "Kim", email: "kim@example.com", service: cut.id, starts: at(3), status: "Cancelled" });
  const read = async () => ({ services: (await gate.read(ctx, "services")).records, appointments: (await gate.read(ctx, "appointments")).records });
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every service and appointment exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.name);
  assert.deepEqual((await shown("upcoming", "appointments_shown")).filter((name) => ["Lena", "Sam", "Kim"].includes(name)), ["Lena", "Sam"]);
  assert.deepEqual((await shown("upcoming", "appointments_shown_2")).filter((name) => ["Lena", "Sam", "Kim"].includes(name)), ["Sam"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "appointment", query: "appointments_record", params: { id: String(lena.id) } })).record;
  assert.deepEqual([page.name, page.email, page.status], ["Lena", "lena@example.com", "Confirmed"]);
  // Visitors: signed in with their email, they read their own appointments and write none of their statuses.
  const live = (await home.apps.apps.get(app.slug, { version: "draft" }, home.options)).definition.public;
  assert.equal(live.signIn, "required");
  assert.deepEqual([live.tables.appointments.rows, live.tables.appointments.owner, live.tables.appointments.can], ["own", "email", ["list", "get", "create"]]);
  assert.equal(live.tables.appointments.write.includes("status"), false, "a visitor never sets a status");
});
