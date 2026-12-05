import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";

// What the Publishing desk's posts_follow_kind run costs as a kind's posts not yet out grow (the speed pass, D-223): the
// stale posts are saved with one records.updateMany a page, so a post adds only what its own rule reads
// (publishing_post_checks: its channel, with the titles of the channel's brand and kind, and its kind), not a whole
// save's statements (its read, its rule, its write, its audit entry and its notice, one after another: 26 a post, 122
// statements for 3 posts and 1606 for 60, when each was saved on its own). Counted on the template installed on the
// test database, a kind with 3 posts not yet out and one with 60.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

test("posts_follow_kind saves a kind's 60 posts not yet out adding only each post's rule reads to what 3 cost", async (context) => {
  const home = await appsHome(context, { slug: "publishing-follow-cost" });
  const { gate, apps, registry, scripts, watches } = home.apps;
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "content_calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const limitField = (await registry.loadTables(home.options)).find((table) => table.key === "publishing_posts").fields.find((field) => field.key === "limit").id;
  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  /** A kind of 280 characters with one channel and `count` of its posts not yet out, half queued and half drafts. */
  const kindWithPosts = async (name, count) => {
    const kind = await gate.create(ctx, "publishing_kinds", { name, family: "Social", max_characters: 280 });
    const channel = await gate.create(ctx, "publishing_channels", { name: `On ${name}`, brand: brand.id, kind: kind.id });
    const posts = await gate.createMany(ctx, "publishing_posts", Array.from({ length: count }, (_, index) => ({
      channel: channel.id, title: `${name} ${index + 1}`, text: "Fresh beans today.", status: index % 2 ? "Draft" : "Queued"
    })));
    return { kind, posts };
  };
  const few = await kindWithPosts("X post", 3);
  const many = await kindWithPosts("Thread", 60);
  const followed = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  await followed(); // anything the setup left due runs before the counting
  // The runs are counted on a clock that stands still: the registry reads a home's tables again (2 statements) once it
  // has trusted them for 5 seconds (registry.js), which a run on a busy machine can outlast; a kind's update reads them
  // as it needs, outside the counting, and the runs then find them as the update left them.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  /**
   * The statements of the run that follows a new limit of 300 on `kind`: the run's alone. The wait before it reads the
   * horizon again until earlier transactions end, as many times as they take, so counting it made the count move.
   */
  const followRun = async ({ kind }) => {
    await gate.update(ctx, "publishing_kinds", kind.id, { max_characters: 300 });
    await earlierTransactionsEnded(home.knex);
    return queriesDuring(home.knex, () => scripts.runDue({ matchChanges: watches.matchChanges }));
  };
  const statements = [await followRun(few), await followRun(many)];
  const limits = async (posts) => [...new Set(await Promise.all(posts.map(async (post) => (await gate.get(ctx, "publishing_posts", post.id))[limitField])))];
  assert.deepEqual([await limits(few.posts), await limits(many.posts)], [[300], [300]], "every post not yet out takes the kind's new limit");
  // Each post more costs its rule's four reads (its channel and the titles of its two links, and its kind), and nothing
  // of a save's own.
  assert.equal(statements[1] - statements[0], 57 * 4, `statements for 3 posts and for 60: ${statements}`);
});
