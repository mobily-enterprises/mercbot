import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What the Publishing desk's scripts save (D-198), read from their record calls as they make them: a template's own tests
// compare only what a script returns, so these are the writes behind its answers. Each runs on the script checks' own
// records, on 10 June 2026. A moment a script takes itself (new Date() in the sandbox) is the sandbox's clock, which no
// test clock reaches: it is checked to be the moment of the run, between the clock read before it and after it.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const TODAY = "2026-06-10";
const run = (key, input, records) => runTemplateScript(pool, "content_calendar", key, { input, records, today: TODAY });
/** The record writes a run made, as [operation, table, …its arguments]. */
const writes = (calls) => calls.filter(({ operation }) => ["create", "update"].includes(operation)).map(({ operation, args }) => [operation, ...args]);
/** `moment` is an ISO time taken between `before` and `after` (ms). */
function assertTakenDuring(moment, before, after) {
  assert.equal(typeof moment, "string", "a moment is saved");
  assert.equal(new Date(moment).toISOString(), moment);
  assert.ok(Date.parse(moment) >= before && Date.parse(moment) <= after, `${moment} is the run's moment`);
}

const queued = { id: "100", channel: "1", brand: "10", kind: "X post", status: "Queued", title: "Winter blend is back", text: "It's back." };

test("publish_result saves a post that went out as Posted, dated now and today, with where it's live and no problem", async () => {
  const before = Date.now();
  const { value, calls } = await run("publish_result", { post: "100", outcome: "posted", live_link: " https://x.com/lanterncoffee/status/1 " }, { publishing_posts: [queued] });
  const after = Date.now();
  assert.deepEqual(value, { notify: "Winter blend is back is out" });
  const [[operation, table, id, { posted_at: postedAt, ...values }]] = writes(calls);
  assert.deepEqual([operation, table, id, values], ["update", "publishing_posts", "100", { status: "Posted", posted_on: TODAY, problem: null, live_link: "https://x.com/lanterncoffee/status/1" }]);
  assertTakenDuring(postedAt, before, after);
});

test("publish_result leaves a post's live link as it was when none is given", async () => {
  const { calls } = await run("publish_result", { post: "100", outcome: "posted" }, { publishing_posts: [{ ...queued, live_link: "https://x.com/lanterncoffee/status/0" }] });
  const [[, , , { posted_at: postedAt, ...values }]] = writes(calls);
  assert.equal(typeof postedAt, "string");
  assert.deepEqual(values, { status: "Posted", posted_on: TODAY, problem: null });
});

test("publish_result saves a post that didn't go out as Failed with why", async () => {
  const { value, calls } = await run("publish_result", { post: "100", outcome: "failed", problem: " X asked to sign in again. " }, { publishing_posts: [queued] });
  assert.deepEqual(value, { notify: "Winter blend is back didn't go out: X asked to sign in again." });
  assert.deepEqual(writes(calls), [["update", "publishing_posts", "100", { status: "Failed", problem: "X asked to sign in again." }]]);
});

test("publish_result saves a failure given no reason as No reason given", async () => {
  const { value, calls } = await run("publish_result", { post: "100", outcome: "failed" }, { publishing_posts: [queued] });
  assert.deepEqual(value, { notify: "Winter blend is back didn't go out: No reason given." });
  assert.deepEqual(writes(calls), [["update", "publishing_posts", "100", { status: "Failed", problem: "No reason given." }]]);
});

test("publish_result saves a post typed in as Typed in, and nothing else of it", async () => {
  const { value, calls } = await run("publish_result", { post: "100", outcome: "typed in" }, { publishing_posts: [queued] });
  assert.deepEqual(value, { notify: "Winter blend is back is typed in" });
  assert.deepEqual(writes(calls), [["update", "publishing_posts", "100", { status: "Typed in" }]]);
});

// copy_post: a channel of a kind that takes words only (pictures "None") gets the copy without its picture.
const toCopy = {
  publishing_kinds: [
    { id: "20", name: "X post", family: "Social", max_characters: 280, pictures: "Optional" },
    { id: "22", name: "Newsletter issue", family: "Newsletter", pictures: "None" }
  ],
  publishing_channels: [
    { id: "1", name: "Lantern on X", brand: "10", kind: "20" },
    { id: "2", name: "Fieldnotes on X", brand: "11", kind: "20" },
    { id: "3", name: "Lantern newsletter", brand: "10", kind: "22" }
  ],
  publishing_posts: [{
    id: "100", channel: "1", status: "Queued", title: "Winter blend is back", text: "Our winter blend is back.", subtitle: "Darker",
    link: "https://lantern.example/winter", hashtags: ["coffee", "winter"], story: "40", picture: "7", alt_text: "A cup of the winter blend",
    ideal_at: "2026-06-12T09:00:00.000Z", notes: "Pin it."
  }]
};
const copied = { status: "Draft", title: "Winter blend is back", text: "Our winter blend is back.", subtitle: "Darker", link: "https://lantern.example/winter", hashtags: ["coffee", "winter"], story: "40", ideal_at: "2026-06-12T09:00:00.000Z", notes: "Pin it." };

test("copy_post copies a post for a channel that takes pictures with its words, picture and their description", async () => {
  const { calls } = await run("copy_post", { post: "100", channel: "2" }, toCopy);
  assert.deepEqual(writes(calls), [["create", "publishing_posts", { channel: "2", ...copied, picture: "7", alt_text: "A cup of the winter blend" }]]);
});

test("copy_post leaves the picture and its description off a copy for a channel that takes words only", async () => {
  const { calls } = await run("copy_post", { post: "100", channel: "3" }, toCopy);
  assert.deepEqual(writes(calls), [["create", "publishing_posts", { channel: "3", ...copied, picture: null, alt_text: null }]]);
});

// A status picked as Posted in the Edit form, or by a bot, comes with no time: the rule dates it.
test("publishing_post_checks dates a post saved as Posted with no time now, on today", async () => {
  const records = {
    publishing_kinds: [{ id: "20", name: "X post", family: "Social", max_characters: 280, pictures: "Optional" }],
    publishing_channels: [{ id: "1", name: "Lantern on X", brand: "10", kind: "20" }]
  };
  const post = { id: "100", channel: "1", title: "Winter blend is back", text: "It's back.", status: "Queued" };
  const person = { type: "person", id: "1", name: "Pat", role: "owner" };
  const before = Date.now();
  const { value } = await run("publishing_post_checks", { action: "update", record: { ...post, status: "Posted" }, previous: post, actor: person }, records);
  const after = Date.now();
  const { posted_at: postedAt, ...set } = value.set;
  assert.deepEqual(set, { brand: "10", kind: "X post", family: "Social", limit: 280, posted_on: TODAY });
  assertTakenDuring(postedAt, before, after);
});
