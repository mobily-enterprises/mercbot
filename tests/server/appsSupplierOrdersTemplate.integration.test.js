import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Suppliers and orders, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/supplierOrdersTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Suppliers and orders takes the new template and keeps every record where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "supplier-orders-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "supplier_orders");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "supplier_orders");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const beans = await gate.create(ctx, "organisations", { name: "Beans Co" });
  await gate.create(ctx, "supplier_orders", { number: "PO-1", supplier: beans.id, ordered_on: day(-5), expected: day(3), status: "Ordered" });
  await gate.create(ctx, "supplier_orders", { number: "PO-2", supplier: beans.id, ordered_on: day(-1), expected: day(30), status: "Draft" });
  const read = async () => Object.fromEntries(await Promise.all(["supplier_orders"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("orders", "supplier_orders_shown", "number"), ["PO-2", "PO-1"]);
  assert.deepEqual(await shown("orders", "supplier_orders_shown_2", "number"), ["PO-1"]);
});
