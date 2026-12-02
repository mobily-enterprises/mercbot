import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The Content calendar, remade as the Publishing desk (D-198): brands, kinds of channel, channels, stories and posts in
// tables of their own. An app made from the old template takes the new version with Has updates and keeps its old posts
// exactly as they were, in their own table; the new posts get their brand, kind and limit from their channel as they're
// saved, and one too long for its channel isn't queued.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/contentCalendarTemplateBefore.json", import.meta.url), "utf8"));
// The Publishing desk as D-198 made it, published in homes before D-200's showcase.
const DESK_BEFORE = JSON.parse(await readFile(new URL("../support/publishingDeskBefore.json", import.meta.url), "utf8"));

async function publishingHome(context, slug) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  return { cleanup, home, ctx: home.ctx({ type: "person", id: String(home.userId), name: "Pat" }) };
}

test("an app on the old Content calendar takes the Publishing desk and keeps its old posts as they were", async (context) => {
  const { cleanup, home, ctx } = await publishingHome(context, "content-calendar-update");
  const index = TEMPLATES.findIndex((template) => template.key === "content_calendar");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "content_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  await gate.create(ctx, "content_posts", { title: "Menu", channel: "Instagram", publish_on: "2026-12-04", status: "Writing" });
  const before = (await gate.read(ctx, "content_posts")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "content_posts")).records, before, "the old posts exactly as they were");
  assert.equal((await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_shown", params: {} })).records.length, 0);
});

test("an app on D-198's Publishing desk, published with its rule live, takes the showcase and keeps its posts", async (context) => {
  const { cleanup, home, ctx } = await publishingHome(context, "publishing-desk-showcase");
  const index = TEMPLATES.findIndex((template) => template.key === "content_calendar");
  const now = TEMPLATES[index];
  TEMPLATES[index] = DESK_BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "content_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id, per_week: 3 });
  await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Winter blend is back", text: "It's back.", status: "Queued" });
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const queue = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_shown", params: {} });
  assert.deepEqual(queue.records.map((row) => [row.title, row.limit]), [["Winter blend is back", 280]]);
});

test("a post takes its brand, kind and limit from its channel, and one too long for it isn't queued", async (context) => {
  const { home, ctx } = await publishingHome(context, "publishing-desk-posts");
  const { app } = await home.apps.installTemplate(ctx, "content_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id });

  const post = await gate.create(ctx, "publishing_posts", { channel: channel.id, text: "Our winter blend is back on the shelves this Friday, with a new label" });
  const page = async (id) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "post", query: "publishing_posts_record", params: { id: String(id) } })).record;
  const saved = await page(post.id);
  assert.deepEqual(
    [saved.title, saved.status, String(saved.brand?.id ?? saved.brand), saved.kind, saved.family, saved.limit],
    ["Our winter blend is back on the shelves…", "Queued", String(brand.id), "X post", "Social", 280]
  );
  const queue = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_shown", params: {} });
  assert.deepEqual(queue.records.map((row) => row.title), ["Our winter blend is back on the shelves…"]);
  const chips = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_brand_values", params: {} });
  assert.deepEqual(chips.totals.map((row) => [row.label, row.count]), [["Lantern Coffee", 1]]);

  await assert.rejects(
    gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Long", text: "x".repeat(281), status: "Queued" }),
    { message: "Too long for X post: 281 characters, and it takes 280. Shorten it, or keep it as a draft.", code: "apps_rule_refused" }
  );
  const draft = await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Long", text: "x".repeat(281), status: "Draft" });
  assert.equal((await page(draft.id)).status, "Draft");
});
