import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// The Publishing desk (D-198) installed and published, as a person uses it: what its jobs say when a change leaves a
// queued post too long for its channel (the post rule refusing the save, as it refuses a person's), and the To approve
// tick's Undo. The desk is installed and published once for the file, on the apps features the file starts once (an
// install is most of the work, 2 s, and the same for every test): each test makes its own brand, kinds, channel and
// posts in it, and its job runs on its own changed record, so no test sees another's.

/**
 * A home whose owner installed the desk and published it: its gate ctx (as Pat), the app, its fields' ids by
 * "table.field", and its jobs run by name on one changed record.
 */
async function deskHome(cleanup, shared) {
  const home = await appsHome(cleanup, { slug: "publishing-desk-live", shared });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "content_calendar");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  const ids = Object.fromEntries((await home.apps.registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const job = (key, id, changed) => home.apps.scripts.runNamed("job", appId, key, { changes: [{ action: "update", changed, record: { id: String(id) } }] }, { kind: "watch" }, null, home.options);
  return { home, ctx, app, appId, ids, job };
}

const fileCleanup = cleanupStack({ after });
let desk = null;
before(async () => {
  const shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
  desk = await deskHome(fileCleanup, shared);
});

const NOTE = "1 queued post no longer fits its channel and keeps its old details until edited.";

test("posts_follow_kind says how many queued posts a kind's new limit leaves too long, which keep their old details", async () => {
  const { home, ctx, job } = desk;
  const { gate } = home.apps;
  const lantern = await gate.create(ctx, "publishing_brands", { name: "Kiln Ceramics" });
  const short = await gate.create(ctx, "publishing_kinds", { name: "Threads post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Kiln on Threads", brand: lantern.id, kind: short.id });
  await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Queued", text: "Twenty characters!!!", status: "Queued" });
  await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "A draft", text: "Twenty characters!!!", status: "Draft" });
  await gate.update(ctx, "publishing_kinds", short.id, { max_characters: 10 });
  assert.deepEqual(await job("posts_follow_kind", short.id, ["max_characters"]), { posts: 1, refused: 1, note: NOTE });
});

test("posts_follow_channel says how many queued posts a channel's new kind leaves too long, which keep their old details", async () => {
  const { home, ctx, job } = desk;
  const { gate } = home.apps;
  const lantern = await gate.create(ctx, "publishing_brands", { name: "Harbour Books" });
  const long = await gate.create(ctx, "publishing_kinds", { name: "Bluesky post", family: "Social", max_characters: 280 });
  const tiny = await gate.create(ctx, "publishing_kinds", { name: "Tiny Bluesky post", family: "Social", max_characters: 10 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Harbour on Bluesky", brand: lantern.id, kind: long.id });
  await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Queued", text: "Twenty characters!!!", status: "Queued" });
  await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "A draft", text: "Twenty characters!!!", status: "Draft" });
  await gate.update(ctx, "publishing_channels", channel.id, { kind: tiny.id });
  assert.deepEqual(await job("posts_follow_channel", channel.id, ["kind"]), { posts: 1, refused: 1, note: NOTE });
});

// The tick queues a draft and the snackbar's Undo (on the post by its id, as it has left To approve) makes it a draft
// again, back under To approve.
test("the To approve tick's Undo makes the post a draft again, back under To approve", async () => {
  const { home, ctx, app, ids } = desk;
  const { gate, runtime } = home.apps;
  const lantern = await gate.create(ctx, "publishing_brands", { name: "Fern Studio" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "Mastodon post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Fern on Mastodon", brand: lantern.id, kind: kind.id });
  const post = await gate.create(ctx, "publishing_posts", { channel: channel.id, title: "Studio open day", text: "Come and see us.", status: "Draft" });
  const queue = (await home.apps.apps.get(app.slug, { version: "live", botNames: false, running: true }, home.options)).definition.screens.queue;
  // The screen's one tick and its Undo, by their labels, as its app test presses it; they're To approve's (its empty words).
  const [tick, untick] = ["(tick)", "(untick)"].map((label) => buttonsOf(queue).filter((button) => button.label === label).map((button) => button.press));
  assert.deepEqual([tick.length, untick.length], [1, 1]);
  const list = tick[0].replace(/\/leading\/checkbox\/do$/u, "").split("/").reduce((node, key) => node[/^\d+$/u.test(key) ? Number(key) : key], queue);
  assert.equal(list.empty, "Nothing to approve: the bot's drafts wait here for your tick.");
  const query = /^=data\.(\w+)$/u.exec(list.rows)[1];
  const press = (path) => runtime.action(ctx, { slug: app.slug, version: "live", screen: "queue", path, row: String(post.id) });
  // This test's own post among those To approve shows (the other tests' drafts wait there too, in the file's one desk).
  const waiting = async () => (await runtime.query(ctx, { slug: app.slug, screen: "queue", query })).records.filter((row) => String(row.id) === String(post.id)).map((row) => row.title);
  const status = async () => (await gate.get(ctx, "publishing_posts", post.id))[ids["publishing_posts.status"]];

  await press(tick[0]);
  assert.deepEqual([await status(), await waiting()], ["Queued", []]);
  await press(untick[0]);
  assert.deepEqual([await status(), await waiting()], ["Draft", ["Studio open day"]]);
});

// Approve all checks each draft against the brand, kind and limit the post keeps a copy of; the post rule checks it
// against its channel's kind as it is now. A kind made shorter since (its posts not yet followed) leaves a draft that
// passes the first check and is refused by the rule: it stays a draft, with the rule's words, and the others are queued.
test("Approve all keeps a draft the post rule refuses as a draft, saying why, and queues the others", async () => {
  const { home, ctx, appId } = desk;
  const { gate } = home.apps;
  const lantern = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const kind = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const channel = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: lantern.id, kind: kind.id });
  const story = await gate.create(ctx, "publishing_stories", { title: "Winter blend", brand: lantern.id });
  const draft = (title, text, ideal) => gate.create(ctx, "publishing_posts", { channel: channel.id, story: story.id, title, text, status: "Draft", ideal_at: ideal });
  await draft("Too long now", "Twenty characters!!!", "2026-12-20T09:00:00.000Z");
  await draft("Short", "Short.", "2026-12-21T09:00:00.000Z");
  await gate.update(ctx, "publishing_kinds", kind.id, { max_characters: 10 });

  const approved = await home.apps.scripts.runNamed("action", appId, "approve_story", { story: String(story.id) }, { kind: "button" }, null, home.options);
  assert.deepEqual(approved, { notify: "1 post queued · 1 stays a draft (Too long now: Too long for X post: 20 characters, and it takes 10. Shorten it, or keep it as a draft.)" });
});
