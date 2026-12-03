import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";

// The Publishing desk's scripts (D-198) at a busy desk's size: each reads every record it acts on, a page of 100 at a
// time, past any page, so nothing past one is left out, and a button stops within its 50 record calls, saying what's
// left. One home, installed once: 101 channels and the newsletter, and more posts than any of the old caps (a page or
// two of due posts, 300 of a week, 40 of a story's drafts, 50 of a brand's week). This home has no time zone, so its day
// is UTC's.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const TODAY = new Date().toISOString().slice(0, 10);
const dayFrom = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// Next week's Monday, as channel_week counts weeks (from Monday).
const NEXT_MONDAY = dayFrom(TODAY, 7 - ((new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7));
const NEXT_SUNDAY = dayFrom(NEXT_MONDAY, 6);
const at = (day, minutes) => new Date(Date.parse(`${day}T09:00:00Z`) + minutes * 60000).toISOString();
const number = (index) => String(index).padStart(3, "0");
const CHANNELS = Array.from({ length: 101 }, (_, index) => `Channel ${number(index + 1)}`);

test("the Publishing desk's scripts read every record they act on at a busy desk's size", async (context) => {
  // Today stands still at noon, the day every post is dated from, which the scripts' today() is too.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
  const home = await appsHome(context, { slug: "publishing-desk-data" });
  const { gate, apps, registry, scripts } = home.apps;
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "content_calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const appId = (await apps.find(app.slug, home.options)).id;
  const run = (kind, key, input = {}) => scripts.runNamed(kind, appId, key, input, { kind: "button" }, null, home.options);
  const ids = Object.fromEntries((await registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  // Rows as a sheet gives them, by the fields' ids, links by their records' names: 500 at a time, every one taken.
  const load = async (table, rows) => {
    for (let start = 0; start < rows.length; start += 500) {
      const sheet = rows.slice(start, start + 500).map((values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [ids[`${table}.${key}`], value])));
      assert.deepEqual(await gate.importRecords(ctx, table, sheet), { imported: sheet.length, errors: [] });
    }
  };

  const brand = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  await load("publishing_kinds", [{ name: "X post", family: "Social", max_characters: "280" }, { name: "Newsletter issue", family: "Newsletter" }]);
  await load("publishing_channels", [
    ...CHANNELS.map((name, index) => ({ name, brand: "Lantern Coffee", kind: "X post", handle: `@c${number(index + 1)}`, per_week: name === "Channel 002" ? "3" : "0" })),
    { name: "Lantern newsletter", brand: "Lantern Coffee", kind: "Newsletter issue" }
  ]);
  // Due: one post on each channel yesterday, Channel 101's the last; 310 queued for next week on Channel 001; one at any
  // time; and last of all, Channel 002's one post next week, on its Sunday.
  await load("publishing_posts", [
    ...CHANNELS.map((channel, index) => ({ channel, title: `Due ${number(index + 1)}`, text: "Out today.", status: "Queued", ideal_at: at(dayFrom(TODAY, -1), index) })),
    ...Array.from({ length: 310 }, (_, index) => ({ channel: "Channel 001", title: `Next week ${number(index + 1)}`, text: "Soon.", status: "Queued", ideal_at: at(NEXT_MONDAY, index) })),
    { channel: "Channel 001", title: "Any time", text: "Whenever suits.", status: "Queued" },
    { channel: "Channel 002", title: "Sunday", text: "On Sunday.", status: "Queued", ideal_at: at(NEXT_SUNDAY, 0) }
  ]);

  await context.test("due_now lists every due post, one at any time after 400 queued, each with its channel's way in", async () => {
    const due = await run("source", "due_now");
    assert.deepEqual(
      due.map((post) => [post.title, post.channel, post.handle]),
      [...CHANNELS.map((channel, index) => [`Due ${number(index + 1)}`, channel, `@c${number(index + 1)}`]), ["Any time", "Channel 001", "@c001"]]
    );
  });

  await context.test("channel_week has every channel, and a short channel's days taken past 300 posts in the week", async () => {
    const rows = await run("source", "channel_week", { week: "next" });
    assert.equal(rows.length, 102);
    assert.deepEqual(rows.filter((row) => row.name === "Channel 101" || row.name === "Lantern newsletter").map((row) => row.name), ["Channel 101", "Lantern newsletter"]);
    const quiet = rows.find((row) => row.name === "Channel 002");
    assert.deepEqual([quiet.queued, quiet.short, quiet.state, quiet.free_days], [1, 2, "2 short", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]]);
  });

  await context.test("Approve all queues a draft that fits though 41 before it don't, and stops within its record calls", async () => {
    const launch = await gate.create(ctx, "publishing_stories", { title: "Launch", brand: brand.id });
    const big = await gate.create(ctx, "publishing_stories", { title: "Big", brand: brand.id });
    const later = dayFrom(TODAY, 40);
    await load("publishing_posts", [
      ...Array.from({ length: 41 }, (_, index) => ({ channel: "Channel 003", story: String(launch.id), title: `Long ${number(index + 1)}`, text: "x".repeat(281), status: "Draft", ideal_at: at(later, index) })),
      { channel: "Channel 003", story: String(launch.id), title: "Fits", text: "Short and sweet.", status: "Draft", ideal_at: at(later, 60) },
      ...Array.from({ length: 60 }, (_, index) => ({ channel: "Channel 004", story: String(big.id), title: `Big ${number(index + 1)}`, text: "Fits.", status: "Draft", ideal_at: at(later, index) }))
    ]);
    assert.deepEqual(await run("action", "approve_story", { story: String(launch.id) }), { notify: "1 post queued · 41 stay drafts (Long 001: too long for X post…)" });
    // A button's run makes at most 50 record calls: the story, its drafts and their kinds read, 47 queued.
    assert.deepEqual(await run("action", "approve_story", { story: String(big.id) }), { notify: "47 posts queued · 13 more fit: press Approve all again" });
    assert.deepEqual(await run("action", "approve_story", { story: String(big.id) }), { notify: "13 posts queued" });
    assert.deepEqual(await run("action", "approve_story", { story: String(big.id) }), { notify: "Nothing to approve in this story." });
  });

  await context.test("Draft this week's newsletter takes every post the brand put out this week, 51 of them, and no newsletter", async () => {
    const yesterday = dayFrom(TODAY, -1);
    await load("publishing_posts", [
      ...Array.from({ length: 51 }, (_, index) => ({ channel: "Channel 005", title: `Out ${number(index + 1)}`, text: "Out.", status: "Posted", posted_on: yesterday, posted_at: at(yesterday, index) })),
      { channel: "Lantern newsletter", title: "Last issue", text: "Hello!", status: "Posted", posted_on: yesterday, posted_at: at(yesterday, 0) }
    ]);
    const made = await run("action", "newsletter_roundup", { brand: String(brand.id) });
    assert.equal(made.notify, "Newsletter drafted from 51 posts");
    const issue = await gate.get(ctx, "publishing_posts", made.go.params.id);
    const text = issue[ids["publishing_posts.text"]];
    assert.deepEqual([text.includes("• Out 001 (Channel 005)"), text.includes("• Out 051 (Channel 005)"), text.includes("Last issue")], [true, true, false]);
  });
});

// A post copies its brand, kind, family and character limit from its channel as it's saved (publishing_post_checks), so
// a channel given another brand or kind, or a kind another name, family or limit, would leave its posts' copies stale:
// the posts not yet out are saved again with the new ones, a queued post the change no longer lets through keeps its
// old ones (it's refused, as a person saving it would be), and posts already out keep what they went out as.
test("the Publishing desk's posts not yet out follow a change to their channel's brand or kind, or to its kind", async (context) => {
  const home = await appsHome(context, { slug: "publishing-follow" });
  const { gate, apps, registry, scripts, watches } = home.apps;
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "content_calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const ids = Object.fromEntries((await registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const lantern = await gate.create(ctx, "publishing_brands", { name: "Lantern Coffee" });
  const harbour = await gate.create(ctx, "publishing_brands", { name: "Harbour Dental" });
  const short = await gate.create(ctx, "publishing_kinds", { name: "X post", family: "Social", max_characters: 280 });
  const thread = await gate.create(ctx, "publishing_kinds", { name: "Thread", family: "Blog", max_characters: 500 });
  const news = await gate.create(ctx, "publishing_channels", { name: "Lantern on X", brand: lantern.id, kind: short.id });
  const other = await gate.create(ctx, "publishing_channels", { name: "Lantern's other X", brand: lantern.id, kind: short.id });
  const post = (channel, title, status, text = "Fresh beans today.") => gate.create(ctx, "publishing_posts", { channel: channel.id, title, text, status });
  const unposted = [await post(news, "Monday", "Queued"), await post(news, "Tuesday", "Draft"), await post(news, "Wednesday", "Failed")];
  const out = await post(news, "Last week", "Posted");
  const twenty = await post(other, "Twenty", "Queued", "Twenty characters!!!");
  const draft = await post(other, "A draft", "Draft", "Twenty characters!!!");
  const copy = async (record) => {
    const saved = await gate.get(ctx, "publishing_posts", record.id);
    return ["brand", "kind", "family", "limit"].map((key) => saved[ids[`publishing_posts.${key}`]]).map((value) => value?.id ?? value);
  };
  const followed = async () => {
    await earlierTransactionsEnded(home.knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };

  await gate.update(ctx, "publishing_channels", news.id, { brand: harbour.id, kind: thread.id });
  await followed();
  for (const record of unposted) assert.deepEqual(await copy(record), [String(harbour.id), "Thread", "Blog", 500], record.title);
  assert.deepEqual(await copy(out), [String(lantern.id), "X post", "Social", 280], "a post already out keeps what it went out as");

  await gate.update(ctx, "publishing_kinds", short.id, { name: "Short post", max_characters: 10 });
  await followed();
  assert.deepEqual(await copy(draft), [String(lantern.id), "Short post", "Social", 10]);
  assert.deepEqual(await copy(twenty), [String(lantern.id), "X post", "Social", 280], "too long for the new limit, it keeps its old details");
});

// The Insights screen's This week list shows the rows of the screen's own channel_week query (data.week), which its
// "Channels on track" figure reads too: the script runs once for the screen, not once for each part.
test("the Publishing desk's Insights screen works out each channel's week once", async (context) => {
  const home = await appsHome(context, { slug: "publishing-insights" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "content_calendar");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const screen = (await home.apps.apps.get(app.slug, { version: "live", botNames: false, running: true }, home.options)).definition.screens.insights;
  const weeks = Object.entries(screen.data).filter(([, query]) => query.script === "channel_week").map(([name, query]) => [name, query.input.week]);
  assert.deepEqual(weeks, [["week", "this"], ["publishing_channels_shown", "next"]]);
  const lists = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if (node.type === "list") lists.push(node.rows);
      Object.values(node).forEach(walk);
    }
  };
  walk(screen.content);
  assert.deepEqual(lists, ["=data.week", "=data.publishing_channels_shown"]);
});
