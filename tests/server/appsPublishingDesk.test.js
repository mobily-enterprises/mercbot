import assert from "node:assert/strict";
import test from "node:test";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The Publishing desk (D-198, D-200): the scripts its app's bot may call are its tools, and its posts' days are the home's.
// Its scripts' own tests run with every template's (appsTemplateScripts.test.js).
const desk = () => __testables.TEMPLATES.find((template) => template.key === "content_calendar");

test("the app's bot may call what's due, each channel's week, how publishing went and a week's newsletter; only the last two write", () => {
  const tools = Object.fromEntries(desk().scripts.filter((script) => script.settings.tool).map((script) => [script.key, Boolean(script.settings.tool.writes)]));
  assert.deepEqual(tools, { channel_week: false, due_now: false, publish_result: true, newsletter_roundup: true });
});

// Copy to a channel's dialog (its app test picks a channel and a time and sees the draft made and opened): it asks which
// channel and when, and copies with both, an empty time keeping the post's own (copy_post's tests).
test("Copy to a channel's dialog asks which channel and when, and copies with both", () => {
  const dialogs = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if (node.type === "dialog" && node.key === "copy") dialogs.push(node);
      Object.values(node).forEach(walk);
    }
  };
  walk(desk().definition.screens.post);
  assert.equal(dialogs.length, 1);
  const [form] = dialogs[0].content;
  assert.deepEqual(form.fields, [
    { field: "channel", hint: "It's copied there as a draft, to fit it" },
    { field: "ideal_at", label: "Ideal time", hint: "Empty keeps this post's time" }
  ]);
  const copy = form.buttons.find((button) => button.label === "Copy");
  assert.deepEqual(copy.do[0], { runScript: { script: "copy_post", input: { post: "=params.id", channel: "=form.channel", ideal_at: "=form.ideal_at" } } });
});

// A post's time is kept in UTC; its day is the one it falls on in the home's time zone (homeDay, D-166 amended). Perth
// is UTC+8 all year: 20:30 UTC on 1 Dec is 2 Dec there, and 18:00 UTC on 2 Dec is already 3 Dec.
test("a post's day is the day its time falls on in the home's time zone: the day it went out, and whether it's due", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const codeOf = (key) => desk().scripts.find((script) => script.key === key).code;
  const inPerth = (key, input, call) => pool.run({
    code: codeOf(key), input, cpuMs: 1000, memory: 32 * 1024 * 1024, wallMs: 5000,
    host: { records: { get: true, list: true } }, call, today: "2026-12-02", timeZone: "Australia/Perth"
  });
  const posted = await inPerth("publishing_post_checks", { record: { title: "Out", text: "Out", status: "Posted", posted_at: "2026-12-01T20:30:00.000Z" } });
  assert.equal(posted.value.set.posted_on, "2026-12-02");
  const tonight = { id: "1", title: "Tonight", status: "Queued", ideal_at: "2026-12-02T18:00:00.000Z", channel: "5" };
  const due = await inPerth("due_now", {}, async (group, name, [table]) => (table === "publishing_posts" ? [tonight] : []));
  assert.deepEqual(due.value, [], "its time is tomorrow in Perth");
});

/**
 * One run of `key` with a test of its own, on the desk's tables as an installed app has them (as saving runs a script's
 * tests): whether it gave `expect`, and its record calls.
 */
async function run(pool, key, scriptTest) {
  const calls = [];
  const counting = { run: (options) => pool.run({ ...options, call: (group, name, args) => (calls.push([group, name, args]), options.call(group, name, args)) }) };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...desk().scripts.find((script) => script.key === key), tests: [{ name: key, ...scriptTest }] }, templateTables(desk()));
  return { result, records: calls.filter(([group]) => group === "records") };
}

/** Channel 1 moved to Harbour (brand 2) as a Thread (kind 2), and `count` of its posts not yet out still Lantern's X posts. */
const moved = (count) => ({
  publishing_brands: [{ name: "Lantern Coffee" }, { name: "Harbour Dental" }],
  publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280 }, { name: "Thread", family: "Blog", max_characters: 500 }],
  publishing_channels: [{ name: "On X", brand: "2", kind: "2" }],
  publishing_posts: [
    { title: "Out", text: "Out.", channel: "1", status: "Posted", brand: "1", kind: "X post", family: "Social", limit: 280 },
    { title: "Already", text: "Moved.", channel: "1", status: "Queued", brand: "2", kind: "Thread", family: "Blog", limit: 500 },
    ...Array.from({ length: count }, (_, index) => ({ title: `Post ${index + 1}`, text: "Soon.", channel: "1", status: index % 2 ? "Draft" : "Queued", brand: "1", kind: "X post", family: "Social", limit: 280 }))
  ]
});
const channelChanged = { changes: [{ action: "update", changed: ["brand", "kind"], record: { id: "1" } }] };
// The posts a run saved, one by one or many in one records.updateMany, as [table, id, values].
const saves = (records) => records.flatMap(([, name, [table, ...rest]]) =>
  name === "update" ? [[table, rest[0], rest[1]]] : name === "updateMany" ? rest[0].map(({ id, values }) => [table, id, values]) : []);
// The run's record calls as it makes them, an updateMany with how many posts it saves.
const shape = (records) => records.map(([, name, args]) => (name === "updateMany" ? `updateMany ${args[1].length}` : name));
// What the calls cost the run's 200 record calls: each post an updateMany saves counts as one (scripts.js callCost).
const cost = (records) => records.reduce((sum, [, name, args]) => sum + (name === "updateMany" ? args[1].length : 1), 0);

test("posts_follow_channel saves again each of a channel's posts not yet out whose copy is stale, past a page of them", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { result, records } = await run(pool, "posts_follow_channel", { input: channelChanged, records: moved(150), expect: { posts: 150 } });
  assert.equal(result.passed, true, JSON.stringify(result));
  const saved = saves(records);
  assert.deepEqual(new Set(saved.map(([, , values]) => JSON.stringify(values))), new Set([JSON.stringify({ brand: "2", kind: "Thread", family: "Blog", limit: 500 })]));
  assert.deepEqual(saved.map(([, id]) => Number(id)).sort((a, b) => a - b), Array.from({ length: 150 }, (_, index) => index + 3), "neither the post out nor the one already moved");
  // The channel, its kind, two pages of its posts, and each page's stale posts saved in one call: 154 record calls.
  assert.deepEqual(shape(records), ["list", "list", "list", "updateMany 99", "list", "updateMany 51"]);
  assert.equal(cost(records), 154);
});

test("posts_follow_channel stops within its run's 200 record calls, saying the next change carries on", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const note = "Some posts not yet out keep their channel's old brand or kind: a run saves what its 200 record calls allow, and the next change to the channel or its kind carries on.";
  const { result, records } = await run(pool, "posts_follow_channel", { input: channelChanged, records: moved(250), expect: { posts: 196, unfinished: true, note } });
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.deepEqual(shape(records), ["list", "list", "list", "updateMany 100", "list", "updateMany 96"]);
  assert.equal(cost(records), 200);
});

test("posts_follow_kind saves again the posts not yet out of every channel of a kind whose limit changed", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const records = {
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 300 }],
    publishing_channels: [{ name: "On X", brand: "1", kind: "1" }, { name: "Also on X", brand: "1", kind: "1" }],
    publishing_posts: [
      { title: "One", text: "One.", channel: "1", status: "Queued", brand: "1", kind: "X post", family: "Social", limit: 280 },
      { title: "Two", text: "Two.", channel: "2", status: "Draft", brand: "1", kind: "X post", family: "Social", limit: 280 },
      { title: "Out", text: "Out.", channel: "2", status: "Posted", brand: "1", kind: "X post", family: "Social", limit: 280 }
    ]
  };
  const input = { changes: [{ action: "update", changed: ["max_characters"], record: { id: "1" } }] };
  const { result, records: calls } = await run(pool, "posts_follow_kind", { input, records, expect: { posts: 2 } });
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.deepEqual(saves(calls).map(([, id, values]) => [id, values.limit]), [["1", 300], ["2", 300]]);
});

// Only a person approves a post (2026-12-12): an approved post (Queued, Typed in, or Failed or Posted, which may be
// queued again) a bot then changes goes back to Draft, so what goes out is always what a person saw. Its words, picture,
// link or channel do; its time doesn't, nor a person's change. (The rule has the most tests a script may have, so these
// run here.)
test("a bot's change to an approved post's words, picture, link or channel sends it back to Draft", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const records = {
    publishing_brands: [{ name: "Lantern Coffee" }],
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280, pictures: "Optional" }, { name: "Newsletter issue", family: "Newsletter", pictures: "None" }],
    publishing_channels: [{ name: "Lantern on X", brand: "1", kind: "1" }, { name: "Lantern newsletter", brand: "1", kind: "2" }]
  };
  const queued = { id: "1", title: "Winter blend", text: "Our winter blend is back.", channel: "1", status: "Queued", ideal_at: "2026-12-10T08:30:00.000Z" };
  const bot = { type: "bot", id: "7", name: "Chorus", role: "bot" };
  const onX = { brand: "1", kind: "X post", family: "Social", limit: 280 };
  /** The rule's answer when `actor` saves the post `before` (the queued one unless given) with `changes`. */
  const saved = async (actor, changes, before = queued) => {
    const input = { action: "update", record: { ...before, ...changes }, previous: before, actor };
    const { result } = await run(pool, "publishing_post_checks", { input, records, expect: null });
    return result.got;
  };
  const typedIn = { ...queued, status: "Typed in" };
  const failed = { ...queued, status: "Failed", problem: "X asked to sign in again on the bot's computer." };
  const darker = "Our winter blend is back, and darker.";
  const posted = { ...queued, status: "Posted", posted_at: "2026-12-10T08:30:00.000Z", posted_on: "2026-12-10" };
  const undated = { posted_at: null, posted_on: null };
  await context.test("its words", async () => assert.deepEqual(await saved(bot, { text: darker }), { set: { ...onX, status: "Draft" } }));
  await context.test("its picture", async () => assert.deepEqual(await saved(bot, { picture: "5" }), { set: { ...onX, status: "Draft" } }));
  await context.test("its link", async () => assert.deepEqual(await saved(bot, { link: "https://lantern.example/winter" }), { set: { ...onX, status: "Draft" } }));
  await context.test("its channel", async () => assert.deepEqual(await saved(bot, { channel: "2" }), { set: { brand: "1", kind: "Newsletter issue", family: "Newsletter", limit: null, status: "Draft" } }));
  await context.test("its time keeps it Queued", async () => assert.deepEqual(await saved(bot, { ideal_at: "2026-12-11T08:30:00.000Z" }), { set: onX }));
  await context.test("a person's change to its words keeps it Queued", async () => assert.deepEqual(await saved({ type: "person", id: "1", name: "Pat", role: "owner" }, { text: "Darker." }), { set: onX }));
  await context.test("a typed-in post's words, queued again", async () => assert.deepEqual(await saved(bot, { text: darker, status: "Queued" }, typedIn), { set: { ...onX, status: "Draft" } }));
  await context.test("a typed-in post's words, still typed in", async () => assert.deepEqual(await saved(bot, { text: darker }, typedIn), { set: { ...onX, status: "Draft" } }));
  await context.test("a failed post's words, queued again", async () => assert.deepEqual(await saved(bot, { text: darker, status: "Queued" }, failed), { set: { ...onX, status: "Draft", problem: null } }));
  // Else its words could change while it's Failed and go out once it's queued again, unchanged since.
  await context.test("a failed post's words, still failed", async () => assert.deepEqual(await saved(bot, { text: darker }, failed), { set: { ...onX, status: "Draft", problem: null } }));
  await context.test("a queued post a bot marks failed, then rewrites and queues again", async () => {
    assert.deepEqual(await saved(bot, { status: "Failed" }), { set: onX }, "marked failed, its words unchanged, it stays Failed");
    assert.deepEqual(await saved(bot, { text: darker, status: "Queued" }, { ...queued, status: "Failed" }), { set: { ...onX, status: "Draft" } });
  });
  await context.test("a failed post a bot queues again unchanged stays Queued", async () => assert.deepEqual(await saved(bot, { status: "Queued" }, failed), { set: { ...onX, problem: null } }));
  await context.test("a posted post's words, queued again", async () => assert.deepEqual(await saved(bot, { text: darker, status: "Queued" }, posted), { set: { ...onX, status: "Draft", ...undated } }));
  // Else its words could change while it's Posted and go out once it's queued again, unchanged since.
  await context.test("a posted post's words, still posted", async () => assert.deepEqual(await saved(bot, { text: darker }, posted), { set: { ...onX, status: "Draft", ...undated } }));
  await context.test("a posted post a bot queues again unchanged stays Queued", async () => assert.deepEqual(await saved(bot, { status: "Queued" }, posted), { set: { ...onX, ...undated } }));
});

// What went wrong belongs to a post that didn't go out: once it's out, typed in or queued again, the Edit form no longer
// keeps the old problem (Mark as posted and publish_result's "typed in" set only the status).
test("a post that failed no longer says what went wrong once it's out, typed in or queued again", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const records = {
    publishing_brands: [{ name: "Lantern Coffee" }],
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280, pictures: "Optional" }],
    publishing_channels: [{ name: "Lantern on X", brand: "1", kind: "1" }]
  };
  const problem = "Instagram asked to sign in again on the bot's computer.";
  const failed = { id: "1", title: "Winter blend", text: "Our winter blend is back.", channel: "1", status: "Failed", problem, ideal_at: "2026-12-10T08:30:00.000Z" };
  const onX = { brand: "1", kind: "X post", family: "Social", limit: 280 };
  const person = { type: "person", id: "1", name: "Pat", role: "owner" };
  const script = { type: "script", id: "40", name: "Records how publishing a post went", role: "script" };
  /** The rule's answer when `actor` saves the failed post with `changes`. */
  const saved = async (actor, changes) => {
    const input = { action: "update", record: { ...failed, ...changes }, previous: failed, actor };
    const { result } = await run(pool, "publishing_post_checks", { input, records, expect: null });
    return result.got;
  };
  const out = { status: "Posted", posted_at: "2026-12-10T09:00:00.000Z", posted_on: "2026-12-10" };
  await context.test("marked as posted", async () => assert.deepEqual(await saved(person, out), { set: { ...onX, problem: null } }));
  await context.test("typed in", async () => assert.deepEqual(await saved(script, { status: "Typed in" }), { set: { ...onX, problem: null } }));
  await context.test("queued again", async () => assert.deepEqual(await saved(person, { status: "Queued" }), { set: { ...onX, problem: null } }));
  await context.test("still failed, it keeps why", async () => assert.deepEqual(await saved(person, { text: "Our winter blend is back, darker." }), { set: onX }));
});

// The sample's dates move on by whole days to the day it's installed (sampleDays.js), so its words name no day of the
// year, weekday, month or holiday: installed in June, "from 10 December" or "Christmas hours" would be wrong, and
// "Rainy Tuesday" would sit on a Thursday. Days a thing happens every week ("on Fridays") stay true.
test("the sample's stories and posts name no date, weekday, month or holiday, as their dates move to the day it's installed", () => {
  const CALENDAR = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Christmas|New Year|Black Friday|Bonfire night|Easter|Halloween|[Hh]alf-term|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2} (and \d{1,2} )?(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/u;
  const words = ["title", "angle", "long_version", "text", "subtitle", "alt_text", "notes"];
  const { publishing_stories: stories, publishing_posts: posts } = desk().sample;
  const dated = [...stories, ...posts].flatMap((row) => words.filter((key) => CALENDAR.test(String(row[key] || ""))).map((key) => `${row.title}: ${row[key]}`));
  assert.deepEqual(dated, []);
});
