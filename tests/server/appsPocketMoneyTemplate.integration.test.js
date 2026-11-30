import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Pocket money, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every child and money move exactly as they were, each child's balance worked out from them.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/pocketMoneyTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old pocket money takes the new template and keeps every record where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "pocket-money-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "pocket_money");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "pocket_money");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const maya = await gate.create(ctx, "kids", { name: "Maya", weekly: 500, saving_for: "A skateboard", goal: 6000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-3), kind: "Gift", amount: 2000 });
  await gate.create(ctx, "money_moves", { kid: maya.id, on: day(-1), kind: "Spent", amount: 300 });
  const read = async () => Object.fromEntries(await Promise.all(["kids", "money_moves"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  assert.deepEqual((await query("kids", "kids_shown")).map((row) => [row.name, row.balance, row.left]), [["Maya", 1700, 4300]]);
  assert.equal((await query("kid", "money_moves_shown", { id: String(maya.id) })).length, 2);
});
