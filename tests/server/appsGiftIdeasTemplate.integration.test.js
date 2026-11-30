import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Gift ideas, with Wish list merged in: an app made from the old template (a board and a table of gifts) takes the new
// version with Has updates and keeps every gift exactly as it was, each in its place: what's not yet given by when, what's
// given apart; and it gains the home's wishes (the shared list items whose kind is wishes), ticked off once given.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/giftIdeasTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Gift ideas takes the new one, keeps every gift, and gains the home's wishes", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "gifts-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "gift_ideas");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "gift_ideas");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const rose = await gate.create(ctx, "contacts", { name: "Rose" });
  await gate.create(ctx, "gifts", { idea: "Scarf", for_whom: rose.id, occasion: "Birthday", when: day(40), status: "Idea" });
  await gate.create(ctx, "gifts", { idea: "Book", for_whom: rose.id, occasion: "Christmas", when: day(5), status: "Bought", price: 1500 });
  await gate.create(ctx, "gifts", { idea: "Flowers", for_whom: rose.id, occasion: "Thank you", when: day(-20), status: "Given", price: 2500 });
  const before = (await gate.read(ctx, "gifts")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "gifts")).records, before, "every gift exactly as it was");
  const shown = async (screen, query) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query })).records.map((row) => row.idea ?? row.title);
  assert.deepEqual((await shown("gifts", "gifts_shown")).filter((idea) => ["Scarf", "Book", "Flowers"].includes(idea)), ["Book", "Scarf"]);
  assert.deepEqual((await shown("gifts", "gifts_shown_2")).filter((idea) => ["Scarf", "Book", "Flowers"].includes(idea)), ["Flowers"]);
  await gate.create(ctx, "list_items", { kind: "wishes", done: false, title: "Kite" });
  await gate.create(ctx, "list_items", { kind: "shopping", done: false, title: "Milk" });
  await gate.create(ctx, "list_items", { kind: "wishes", done: true, title: "Puzzle" });
  assert.deepEqual((await shown("wishes", "list_items_shown")).filter((title) => ["Kite", "Milk", "Puzzle"].includes(title)), ["Kite"]);
  assert.deepEqual((await shown("wishes", "list_items_shown_2")).filter((title) => ["Kite", "Milk", "Puzzle"].includes(title)), ["Puzzle"]);
});
