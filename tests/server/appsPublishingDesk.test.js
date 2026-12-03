import assert from "node:assert/strict";
import test from "node:test";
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

// Copy to a channel's dialog (its app test presses Copy with no channel picked, and is asked for one): it asks which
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

// The desk's tables as an installed app has them, for a script run against fake records (as saving runs a script's tests).
const tables = () => desk().tables.map(({ key, fields }) => ({
  id: `t_${key}`,
  key,
  label: key,
  obsolete: false,
  fields: fields.map((field) => ({
    id: `f_${key}_${field.key}`,
    key: field.key,
    label: field.label || field.key,
    type: field.type,
    options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}`, ...(field.rollup ? { rollup: field.rollup } : {}) },
    obsolete: false
  }))
}));

/** One run of `key` with a test of its own: whether it gave `expect`, and its record calls. */
async function run(pool, key, scriptTest) {
  const calls = [];
  const counting = { run: (options) => pool.run({ ...options, call: (group, name, args) => (calls.push([group, name, args]), options.call(group, name, args)) }) };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...desk().scripts.find((script) => script.key === key), tests: [{ name: key, ...scriptTest }] }, tables());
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
