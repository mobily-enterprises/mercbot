import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Content calendar's scripts write, and the post rule's branches its own tests leave out. A script's own tests
// (D-35) check only what it returns, so each record a script writes is checked here as the script makes the call, on
// the script checks' own records; a refusal the post rule would make is answered as the data gate throws it.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const TODAY = "2026-06-10";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const run = (script, input, records, answer) => runTemplateScript(pool, "content_calendar", script, { today: TODAY, input, records }, answer);
/** The record calls of one kind a run made, each as its arguments. */
const made = (calls, operation) => calls.filter((call) => call.operation === operation).map((call) => call.args);

const CHANNELS = [
  { id: "1", name: "Lantern on X", brand: "10", kind: "20" },
  { id: "2", name: "Lantern on Instagram", brand: "10", kind: "21" },
  { id: "3", name: "Lantern newsletter", brand: "10", kind: "22" }
];
const KINDS = [
  { id: "20", name: "X post", family: "Social", max_characters: 280, pictures: "Optional" },
  { id: "21", name: "Instagram post", family: "Social", max_characters: 2200, pictures: "Required" },
  { id: "22", name: "Newsletter issue", family: "Newsletter", pictures: "None" }
];
const ON_X = { brand: "10", kind: "X post", family: "Social", limit: 280 };
const BOT = { type: "bot", id: "7", name: "Chorus", role: "bot" };
const PERSON = { type: "person", id: "1", name: "Pat", role: "owner" };
const post = (values) => ({ title: "Winter blend", text: "Our winter blend is back.", channel: "1", ...values });
const checked = async (input) => (await run("publishing_post_checks", input, { publishing_channels: CHANNELS, publishing_kinds: KINDS })).value;

test("a bot's change to a queued post's words sends it back to Draft", async () => {
  const set = await checked({ action: "update", record: post({ text: "Our winter blend is back, cheaper.", status: "Queued" }), previous: post({ status: "Queued" }), actor: BOT });
  assert.deepEqual(set, { set: { status: "Draft", ...ON_X } });
});

test("a bot's change to a posted post's picture sends it back to Draft, without its dates", async () => {
  const out = { status: "Posted", posted_at: "2026-06-09T08:00:00.000Z", posted_on: "2026-06-09" };
  const set = await checked({ action: "update", record: post({ ...out, picture: "6" }), previous: post({ ...out, picture: "5" }), actor: BOT });
  assert.deepEqual(set, { set: { status: "Draft", posted_at: null, posted_on: null, ...ON_X } });
});

test("a script's change to a queued post's words keeps it queued", async () => {
  const set = await checked({ action: "update", record: post({ text: "Back, cheaper.", status: "Queued" }), previous: post({ status: "Queued" }), actor: { type: "script" } });
  assert.deepEqual(set, { set: ON_X });
});

test("a failed post queued again loses what went wrong", async () => {
  const problem = "The site asked to sign in again.";
  const set = await checked({ action: "update", record: post({ status: "Queued", problem }), previous: post({ status: "Failed", problem }), actor: PERSON });
  assert.deepEqual(set, { set: { problem: null, ...ON_X } });
});

test("a post marked Posted with no time is timed now and dated today", async () => {
  const { set } = await checked({ action: "update", record: post({ status: "Posted" }), previous: post({ status: "Queued" }), actor: PERSON });
  assert.match(set.posted_at, ISO);
  assert.deepEqual({ ...set, posted_at: "now" }, { posted_at: "now", posted_on: TODAY, ...ON_X });
});

// publish_result: what each outcome saves on the post.
const QUEUED = { publishing_posts: [{ id: "100", channel: "1", brand: "10", kind: "X post", status: "Queued", title: "Winter blend is back", text: "It's back." }] };
const published = async (input) => made((await run("publish_result", { post: "100", ...input }, QUEUED)).calls, "update");

test("a post published is saved Posted, timed and dated, with where it's live and nothing gone wrong", async () => {
  const [[table, id, values]] = await published({ outcome: "posted", live_link: "https://x.com/lanterncoffee/status/1" });
  assert.match(values.posted_at, ISO);
  assert.deepEqual([table, id, { ...values, posted_at: "now" }], ["publishing_posts", "100", {
    status: "Posted", posted_at: "now", posted_on: TODAY, problem: null, live_link: "https://x.com/lanterncoffee/status/1"
  }]);
});

test("a post that failed is saved Failed with why, or with no reason given", async () => {
  assert.deepEqual(await published({ outcome: "failed", problem: "The site asked to sign in again." }), [["publishing_posts", "100", { status: "Failed", problem: "The site asked to sign in again." }]]);
  assert.deepEqual(await published({ outcome: "failed" }), [["publishing_posts", "100", { status: "Failed", problem: "No reason given." }]]);
});

test("a post typed in is saved Typed in", async () => {
  assert.deepEqual(await published({ outcome: "typed in" }), [["publishing_posts", "100", { status: "Typed in" }]]);
});

test("a draft is never saved as published", async () => {
  const records = { publishing_posts: [{ ...QUEUED.publishing_posts[0], status: "Draft" }] };
  assert.deepEqual(made((await run("publish_result", { post: "100", outcome: "posted" }, records)).calls, "update"), []);
});

// copy_post: what the copy is made with.
const WITH_PICTURE = { publishing_channels: CHANNELS, publishing_kinds: KINDS, publishing_posts: [{ id: "100", channel: "1", status: "Queued", title: "Winter blend is back", text: "It's back.", picture: "5", alt_text: "A cup of the winter blend" }] };

test("a copy for a words-only channel leaves its picture and alt text behind", async () => {
  const { value, calls } = await run("copy_post", { post: "100", channel: "3" }, WITH_PICTURE);
  assert.deepEqual(value.notify, "Copied for Lantern newsletter as a draft");
  assert.deepEqual(made(calls, "create"), [["publishing_posts", {
    channel: "3", status: "Draft", title: "Winter blend is back", text: "It's back.", subtitle: null, link: null, hashtags: null, story: null,
    picture: null, alt_text: null, ideal_at: null, notes: null
  }]]);
});

test("a copy for a channel that takes pictures keeps them", async () => {
  const { calls } = await run("copy_post", { post: "100", channel: "2" }, WITH_PICTURE);
  assert.deepEqual(made(calls, "create").map(([, values]) => [values.picture, values.alt_text]), [["5", "A cup of the winter blend"]]);
});

// newsletter_roundup: the draft it makes.
test("a brand's newsletter draft lists the week's posts with their channel and live link, and leaves older posts and newsletters out", async () => {
  const records = {
    publishing_brands: [{ id: "10", name: "Lantern Coffee" }],
    publishing_kinds: KINDS,
    publishing_channels: CHANNELS,
    publishing_posts: [
      { id: "100", channel: "1", brand: "10", family: "Social", status: "Posted", posted_on: "2026-06-08", title: "Monday beans", live_link: "https://x.com/lanterncoffee/status/1" },
      { id: "101", channel: "2", brand: "10", family: "Social", status: "Posted", posted_on: "2026-06-10", title: "Cups" },
      { id: "102", channel: "1", brand: "10", family: "Social", status: "Posted", posted_on: "2026-06-03", title: "Too old" },
      { id: "103", channel: "1", brand: "10", family: "Social", status: "Queued", title: "Not out yet" },
      { id: "104", channel: "3", brand: "10", family: "Newsletter", status: "Posted", posted_on: "2026-06-09", title: "Last issue" }
    ]
  };
  const { calls } = await run("newsletter_roundup", { brand: "10" }, records);
  assert.deepEqual(made(calls, "create"), [["publishing_posts", {
    channel: "3",
    status: "Draft",
    title: "This week at Lantern Coffee",
    subtitle: "2 things we shared this week, in case you missed them.",
    text: "Hello!\n\nHere's what we shared this week:\n\n• Monday beans (Lantern on X)\n  https://x.com/lanterncoffee/status/1\n• Cups (Lantern on Instagram)\n\nSee you next week."
  }]]);
});

// posts_follow_channel and posts_follow_kind: what they save, a queued post that no longer fits, and the run's calls.
const tooLong = (title) => new Error(`Too long for X post: 300 characters, and it takes 280. Shorten it, or keep it as a draft. (${title})`);
/** The data gate's answer when saving `refusedId` with its channel's new details refuses it, as the post rule would. */
const refusing = (refusedId) => (group, operation, args) => {
  if (group !== "records") return undefined;
  if (operation === "updateMany" && args[1].some((change) => change.id === refusedId)) throw tooLong(refusedId);
  if (operation === "update" && args[1] === refusedId) throw tooLong(refusedId);
  return undefined;
};
const OLD = { brand: "1", kind: "Blog post", family: "Blog", limit: null };

test("a channel's new kind reaches its posts not yet out, and a queued post that no longer fits keeps its old details", async () => {
  const records = {
    publishing_brands: [{ name: "Lantern Coffee" }],
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280 }],
    publishing_channels: [{ name: "Lantern on X", brand: "1", kind: "1" }],
    publishing_posts: [
      { title: "Soon", text: "Soon.", channel: "1", status: "Queued", ...OLD },
      { title: "Long", text: "x".repeat(300), channel: "1", status: "Queued", ...OLD },
      { title: "Idea", text: "Later.", channel: "1", status: "Draft", ...OLD }
    ]
  };
  const { value, calls } = await run("posts_follow_channel", { changes: [{ action: "update", changed: ["kind"], record: { id: "1" } }] }, records, refusing("2"));
  assert.deepEqual(value, { posts: 2, refused: 1, note: "1 queued post no longer fits its channel and keeps its old details until edited." });
  const NEW = { brand: "1", kind: "X post", family: "Social", limit: 280 };
  assert.deepEqual(made(calls, "update"), [["publishing_posts", "1", NEW], ["publishing_posts", "2", NEW], ["publishing_posts", "3", NEW]]);
});

test("a channel with more posts to follow than a run's 200 calls saves what they allow and says it's unfinished", async () => {
  const records = {
    publishing_brands: [{ name: "Lantern Coffee" }],
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280 }],
    publishing_channels: [{ name: "Lantern on X", brand: "1", kind: "1" }],
    publishing_posts: Array.from({ length: 250 }, (_, index) => ({ title: `Post ${index + 1}`, text: "Soon.", channel: "1", status: "Queued", ...OLD }))
  };
  const { value, calls } = await run("posts_follow_channel", { changes: [{ action: "update", changed: ["kind"], record: { id: "1" } }] }, records);
  assert.deepEqual(value, {
    posts: 196,
    unfinished: true,
    note: "Some posts not yet out keep their channel's old brand or kind: a run saves what its 200 record calls allow, and the next change to the channel or its kind carries on."
  });
  assert.deepEqual(made(calls, "updateMany").map(([, changes]) => changes.length), [100, 96]);
  assert.deepEqual(made(calls, "updateMany")[0][1][0], { id: "1", values: { brand: "1", kind: "X post", family: "Social", limit: 280 } });
});

test("a kind's new limit that a queued post no longer fits leaves it with its old details, and says so", async () => {
  const records = {
    publishing_brands: [{ name: "Lantern Coffee" }],
    publishing_kinds: [{ name: "X post", family: "Social", max_characters: 280 }],
    publishing_channels: [{ name: "On X", brand: "1", kind: "1" }],
    publishing_posts: [
      { title: "One", text: "One.", channel: "1", status: "Queued", brand: "1", kind: "X post", family: "Social", limit: 500 },
      { title: "Long", text: "x".repeat(300), channel: "1", status: "Queued", brand: "1", kind: "X post", family: "Social", limit: 500 }
    ]
  };
  const { value, calls } = await run("posts_follow_kind", { changes: [{ action: "update", changed: ["max_characters"], record: { id: "1" } }] }, records, refusing("2"));
  assert.deepEqual(value, { posts: 1, refused: 1, note: "1 queued post no longer fits its channel and keeps its old details until edited." });
  assert.deepEqual(made(calls, "update")[0], ["publishing_posts", "1", { brand: "1", kind: "X post", family: "Social", limit: 280 }]);
});

// approve_story: the run's 50 calls, and a draft the post rule refuses as its channel's kind is now.
const story = (posts) => ({
  publishing_stories: [{ id: "40", title: "Winter blend launch", brand: "10" }],
  publishing_kinds: KINDS,
  publishing_posts: posts.map((values) => ({ story: "40", channel: "1", kind: "X post", limit: 280, status: "Draft", ...values }))
});

test("Approve all queues what its 50 calls allow and says how many more fit", async () => {
  const drafts = Array.from({ length: 60 }, (_, index) => ({ title: `Post ${index + 1}`, text: "Short." }));
  const { value, calls } = await run("approve_story", { story: "40" }, story(drafts));
  assert.deepEqual(value, { notify: "47 posts queued · 13 more fit: press Approve all again" });
  assert.equal(made(calls, "update").length, 47);
});

test("Approve all keeps a draft the post rule refuses, in the rule's words", async () => {
  const { value } = await run("approve_story", { story: "40" }, story([{ title: "Long", text: "Long enough now." }, { title: "Short", text: "Short." }]), refusing("1"));
  assert.deepEqual(value, { notify: "1 post queued · 1 stays a draft (Long: Too long for X post: 300 characters, and it takes 280. Shorten it, or keep it as a draft. (1))" });
});
