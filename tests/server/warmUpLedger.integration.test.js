import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createWarmUpLedger } from "../../packages/account/src/server/warmUpLedger.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What a warm-up of a provider's prompt cache reads and claims (D-274), on the database every server shares (D-15):
// the latest real call on a kind of AI in a recent range that sent the shared start (usage_events.shared_start: a bot's
// reply, the Builder's aside), a warm-up's own calls aside, and one server's turn per provider at a time.

async function setup(context) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  // The latest call is any home's, so each test starts with none: this file's own copy of the database holds no other's.
  await knex("usage_events").del();
  const at = new Date();
  const minutesAgo = (minutes) => new Date(at.getTime() - minutes * 60 * 1000);
  const servedBy = { premium: "together", economy: "deepinfra", images: "gemini" };
  /** A call `minutes` ago on a kind of AI, for a purpose; `sharedStart` when it sent the start every home's bots share. */
  const call = (kind, purpose, minutes, sharedStart = false) => ({ workspace_id: 0, kind, purpose, state: "done", served_by: servedBy[kind], shared_start: sharedStart, created_at: minutesAgo(minutes) });
  return {
    knex,
    at,
    minutesAgo,
    call,
    ledger: (server) => createWarmUpLedger({ resources, systemContext, server })
  };
}

// A warm-up sends the shared start too, so it counts (the owner, 7 Dec: the gap since the last call that sent it, real
// or warm-up, stays within 10 minutes); a call that failed warmed nothing.
test("the latest call on a kind of AI that sent the shared start since a moment is found, a warm-up's too; another kind's, a failed and older ones aren't", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  await knex("usage_events").insert([call("premium", "chat", 20, true), { ...call("premium", "chat", 1, true), state: "failed" }, call("economy", "background", 2, true)]);
  const one = ledger("server-1");
  assert.equal(await one.lastCallAt({ kind: "premium", since: minutesAgo(15) }), null, "only a failed call and an older one");
  await knex("usage_events").insert(call("premium", "warm_up", 7, true));
  assert.deepEqual(await one.lastCallAt({ kind: "premium", since: minutesAgo(15) }), minutesAgo(7), "a warm-up, 7 minutes ago");
  await knex("usage_events").insert(call("premium", "chat", 5, true));
  assert.deepEqual(await one.lastCallAt({ kind: "premium", since: minutesAgo(15) }), minutesAgo(5), "the real one, 5 minutes ago");
  assert.deepEqual(await one.lastCallAt({ kind: "economy", since: minutesAgo(15) }), minutesAgo(2), "each kind its own");
});

test("a bot's chat reply that sent the shared start warmed the fast AI", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  await knex("usage_events").insert(call("premium", "chat", 3, true));
  assert.deepEqual(await ledger("server-1").lastCallAt({ kind: "premium", since: minutesAgo(10) }), minutesAgo(3));
});

test("a bot's background work that sent the shared start warmed the slow AI", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  await knex("usage_events").insert(call("economy", "background", 4, true));
  assert.deepEqual(await ledger("server-1").lastCallAt({ kind: "economy", since: minutesAgo(10) }), minutesAgo(4));
});

test("the Builder's calls, which don't send the shared start, warmed neither AI", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  // Its reply in another chat, on the fast AI, and in its own chat, on the slow AI's Standard route.
  await knex("usage_events").insert([call("premium", "chat", 2), call("economy", "build", 2)]);
  const one = ledger("server-1");
  assert.equal(await one.lastCallAt({ kind: "premium", since: minutesAgo(10) }), null, "the fast AI");
  assert.equal(await one.lastCallAt({ kind: "economy", since: minutesAgo(10) }), null, "the slow AI");
});

test("a browser step and a picture warmed no AI bots' replies run on", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  await knex("usage_events").insert([call("premium", "browser", 2), call("images", "pictures", 2)]);
  const one = ledger("server-1");
  assert.equal(await one.lastCallAt({ kind: "premium", since: minutesAgo(10) }), null, "the fast AI");
  assert.equal(await one.lastCallAt({ kind: "economy", since: minutesAgo(10) }), null, "the slow AI");
});

test("a reply's own other calls, which don't send the shared start, warmed neither AI", async (context) => {
  const { knex, ledger, call, minutesAgo } = await setup(context);
  // A status line or a check a reply asks on the way runs as its work, and a summary as background work.
  await knex("usage_events").insert([call("premium", "chat", 2), call("economy", "background", 2)]);
  const one = ledger("server-1");
  assert.equal(await one.lastCallAt({ kind: "premium", since: minutesAgo(10) }), null, "the fast AI");
  assert.equal(await one.lastCallAt({ kind: "economy", since: minutesAgo(10) }), null, "the slow AI");
});

test("a provider's warm-up is claimed by one server at a time, again once the claim is older than it holds", async (context) => {
  const { ledger, at } = await setup(context);
  const [one, two] = [ledger("server-1"), ledger("server-2")];
  const claimFor = 14 * 60 * 1000;
  const later = (ms) => new Date(at.getTime() + ms);
  assert.equal(await one.claim({ provider: "together", at, claimFor }), true, "the first claim");
  assert.equal(await two.claim({ provider: "together", at: later(claimFor - 1000), claimFor }), false, "another server's, within it");
  assert.equal(await two.claim({ provider: "deepinfra", at, claimFor }), true, "each provider its own");
  assert.equal(await two.claim({ provider: "together", at: later(claimFor + 1000), claimFor }), true, "after it");
});
