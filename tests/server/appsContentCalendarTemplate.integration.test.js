import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The Content calendar, remade as the Publishing desk (D-198): brands, kinds of channel, channels, stories and posts in
// tables of their own. An app made from the old template takes the new version with Has updates and keeps its old posts
// exactly as they were, in their own table; the new posts get their brand, kind and limit from their channel as they're
// saved, and one too long for its channel isn't queued.
const BEFORE = await templateBefore("contentCalendarTemplateBefore.json");
// The Publishing desk as D-198 made it, published in homes before D-200's showcase.
const DESK_BEFORE = await templateBefore("publishingDeskBefore.json");

/**
 * A new home whose person (a member, as a home's owner always is) installed the Publishing desk and published it, with
 * Lantern Coffee's X channel (an X post takes 280 characters), and a post's page as its person reads it.
 */
async function publishingDesk(context, slug) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "content_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id });
  const page = async (id) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "post", query: "publishing_posts_record", params: { id: String(id) } })).record;
  return { home, ctx, app, gate, brand, channel, page };
}

// Each old app is installed, published and given its records in its suite's hook; its test is the update and what it kept.
describe("an app on the old Content calendar", () => {
  const cleanup = cleanupStack({ after });
  let home, ctx, app, takeUpdate, was;
  before(async () => {
    cleanup.after(() => mock.timers.reset());
    ({ home, ctx, app, takeUpdate } = await oldTemplateApp({ after: cleanup.after, mock }, { key: "content_calendar", slug: "content-calendar-update", before: BEFORE }));
    await home.apps.gate.create(ctx, "content_posts", { title: "Menu", channel: "Instagram", publish_on: "2026-12-04", status: "Writing" });
    was = (await home.apps.gate.read(ctx, "content_posts")).records;
  });

  // Time limit: 25 s, its own: the template's update, its behaviour, is its work, and with it the Publishing desk's
  // scripts' own tests run as its new version is saved and published; measured 8.8 s with 10 files at a time
  // (tl-diag-node.log), past 10.0 s with 12 (tl-node.log) and 5.9 s with 9 (tl-node-rerun.log), 12 Dec 2026.
  test("takes the Publishing desk and keeps its old posts as they were", { timeout: 25_000 }, async () => {
    const result = await takeUpdate();
    assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
    assert.deepEqual((await home.apps.gate.read(ctx, "content_posts")).records, was, "the old posts exactly as they were");
    assert.equal((await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_shown", params: {} })).records.length, 0);
  });
});

describe("an app on D-198's Publishing desk, published with its rule live", () => {
  const cleanup = cleanupStack({ after });
  const tables = ["publishing_brands", "publishing_kinds", "publishing_channels", "publishing_stories", "publishing_posts"];
  let home, ctx, app, takeUpdate, records, was;
  before(async () => {
    cleanup.after(() => mock.timers.reset());
    ({ home, ctx, app, takeUpdate, records } = await oldTemplateApp({ after: cleanup.after, mock }, { key: "content_calendar", slug: "publishing-desk-showcase", before: DESK_BEFORE }));
    const { gate } = home.apps;
    const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
    const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
    const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: brand.id, kind: kind.id, per_week: 3 });
    await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Winter blend is back", text: "It's back.", status: "Queued" });
    const story = await gate.create(ctx, "publishing_stories", { title: "Winter blend launch", brand: brand.id, key_date: "2026-12-10" });
    await gate.create(ctx, "publishing_posts", { channel: channel.id, story: story.id, title: "Out", text: "Out now.", status: "Posted", posted_at: "2026-12-05T08:02:00.000Z" });
    was = await records(tables);
  });

  // Time limit: 20 s, its own: the template's update, its behaviour, is its work, as above; measured 9.9 s with 12 files
  // at a time (tl-node.log) and 4.8 s with 9 (tl-node-rerun.log), 12 Dec 2026.
  test("takes the showcase and keeps its posts", { timeout: 20_000 }, async () => {
    const result = await takeUpdate();
    assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
    // Each record exactly as it was: the showcase's new fields are counts worked out from the posts (each channel's,
    // brand's and story's to approve and out so far), the day a post went out, new and empty on the posts kept, and a
    // channel's Posts to approve again, unticked.
    const fieldIds = Object.fromEntries((await home.apps.registry.loadTables(home.options)).map((table) => [table.key, Object.fromEntries(table.fields.map((field) => [field.key, field.id]))]));
    const added = (table, values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [fieldIds[table][key], value]));
    assert.deepEqual(await records(tables), {
      publishing_brands: was.publishing_brands.map((record) => ({ ...record, ...added("publishing_brands", { drafts: 0, posted: 1 }) })),
      publishing_kinds: was.publishing_kinds,
      publishing_channels: was.publishing_channels.map((record) => ({ ...record, ...added("publishing_channels", { drafts: 0, posted: 1, reapproving: null }) })),
      publishing_stories: was.publishing_stories.map((record) => ({ ...record, ...added("publishing_stories", { drafts: 0 }) })),
      publishing_posts: was.publishing_posts.map((record) => ({ ...record, ...added("publishing_posts", { posted_on: null }) }))
    }, "every record exactly as it was");
    const queue = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "queue", query: "publishing_posts_shown", params: {} });
    assert.deepEqual(queue.records.map((row) => [row.title, row.limit]), [["Winter blend is back", 280]]);
  });
});

// Four tests of a post on one installed desk, each making its own posts: the first reads the queue and its chips before
// the others add theirs, and the others read only the posts they made.
test("the Publishing desk's posts: their channel's limits, a bot's drafts, and who approves", async (context) => {
  const { home, ctx, app, gate, brand, channel, page } = await publishingDesk(context, "publishing-desk-posts");
  const bot = { ...ctx, actor: { type: "bot", id: "7", name: "Chorus" } };
  const status = async (made) => (await page(made.id)).status;

  await context.test("a post takes its brand, kind and limit from its channel, and one too long for it isn't queued", async () => {
    const post = await gate.create(ctx, "publishing_posts", { channel: channel.id, text: "Our winter blend is back on the shelves this Friday, with a new label" });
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

  // Only a person approves a post (Queued): the rule marked any post saved without a status Queued, a bot's too, so that
  // rested on the bot's instructions alone. A bot's new post is a Draft, with no status or asking for Queued.
  await context.test("a bot's new post is saved as a Draft, and a person's with no status is Queued", async () => {
    assert.equal(await status(await gate.create(bot, "publishing_posts", { channel: channel.id, text: "A bot's idea" })), "Draft");
    assert.equal(await status(await gate.create(bot, "publishing_posts", { channel: channel.id, text: "A bot's push", status: "Queued" })), "Draft");
    assert.equal(await status(await gate.create(ctx, "publishing_posts", { channel: channel.id, text: "Pat's post" })), "Queued");
  });

  // Only a person approves a post, yet a bot's data_update still moved a Draft to Queued (or straight to Typed in or Posted,
  // which due_now and publishing take as approved), and its new post asking for Typed in or Posted kept it. A bot never takes
  // a post out of Draft; a person does, and Approve all's script, which only a person's button runs, does too.
  await context.test("a bot never takes a post out of Draft, and a person approves it", async () => {
    assert.equal(await status(await gate.create(bot, "publishing_posts", { channel: channel.id, text: "Typed in already", status: "Typed in" })), "Draft");
    assert.equal(await status(await gate.create(bot, "publishing_posts", { channel: channel.id, text: "Out already", status: "Posted" })), "Draft");
    const idea = await gate.create(bot, "publishing_posts", { channel: channel.id, text: "A bot's idea" });
    for (const next of ["Queued", "Typed in", "Posted"]) {
      await assert.rejects(
        gate.update(bot, "publishing_posts", idea.id, { status: next }),
        { statusCode: 400, code: "apps_rule_refused", message: "Only a person approves a post: “A bot's idea” stays a draft until someone approves it." },
        next
      );
    }
    assert.equal(await status(idea), "Draft");
    await gate.update(ctx, "publishing_posts", idea.id, { status: "Queued" });
    assert.equal(await status(idea), "Queued");
    // Once a person approved it, the bot records how publishing it went.
    await gate.update(bot, "publishing_posts", idea.id, { status: "Posted" });
    assert.equal(await status(idea), "Posted");
  });

  // What a person approved is what goes out (2026-12-12): a bot that rewrites a Queued post sends it back to Draft, for
  // a person to approve again; moving its time leaves it Queued.
  await context.test("a bot's rewrite of a queued post sends it back to Draft, and a new time keeps it Queued", async () => {
    const post = await gate.create(ctx, "publishing_posts", { channel: channel.id, text: "Winter blend, Friday", ideal_at: "2026-12-10T08:30:00.000Z" });
    await gate.update(bot, "publishing_posts", post.id, { ideal_at: "2026-12-11T08:30:00.000Z" });
    assert.equal(await status(post), "Queued");
    await gate.update(bot, "publishing_posts", post.id, { text: "Winter blend, Saturday" });
    assert.equal(await status(post), "Draft");
  });
});
