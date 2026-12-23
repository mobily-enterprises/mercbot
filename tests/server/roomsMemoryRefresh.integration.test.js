import assert from "node:assert/strict";
import test from "node:test";
import { generateOnce } from "@jskit-ai/agent/server";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// When a bot's rooms memory is refreshed, and how (D-113; B2's test 3): soon once a public chat's new words pass the
// threshold, else a day after the last; one server at a time, whose lease is renewed while it writes; never over a
// digest written meanwhile; again later, waiting longer each time, when it fails; and made again from the chats
// themselves once a public chat is deleted, without it, at once on a serving server. A stand-in writes every digest;
// no provider is called.

/** A promise and its resolve, for a stand-in to wait on. */
function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
}

/**
 * A home with Anna, Ben, Chef, and Garden, a public chat of theirs with Chef; `write` stands in for the digest's writer.
 * `say(text)` is Anna's message in Garden, or `by` Ben's, or in `chatId`. `asked` holds each ask's due times, in minutes
 * from the ask itself, and `renewals` each lease renewal.
 */
async function gardenHome(context, write) {
  // Each ask's waits as the ask wrote them (`asked`, one list of [bot, minutes] an ask): a trigger of this file's own
  // database copy tells each bot's due time as minutes from the writing statement's own now(), and the ask waits to hear
  // of each of its bots. Each lease renewal as it asks, a promise of whether the run still held it (`renewals`).
  const asked = [];
  const renewals = [];
  const heard = new Map();
  const hearDue = (botId) => new Promise((resolve) => heard.set(botId, resolve));
  const records = (real) => ({
    ...real,
    roomsMemory: {
      ...real.roomsMemory,
      ask: async (bots, how, options) => {
        const ids = [...new Set(bots.map((bot) => String(bot.botId)))].sort();
        const due = ids.map(hearDue);
        await real.roomsMemory.ask(bots, how, options);
        asked.push(await Promise.all(due));
      },
      renew: (...args) => {
        const renewal = real.roomsMemory.renew(...args);
        renewals.push(renewal);
        return renewal;
      }
    }
  });
  const kit = await startChatTurns(context, { writeMemory: (...args) => write(...args), records });
  await kit.knex.raw(`create or replace function test_rooms_memory_due() returns trigger language plpgsql as $$
    begin perform pg_notify('test_rooms_memory_due', new.bot_id || ' ' || (extract(epoch from new.due_at - now()) / 60)::text); return new; end $$`);
  await kit.knex.raw("drop trigger if exists test_rooms_memory_due on rooms_memory_queue");
  await kit.knex.raw("create trigger test_rooms_memory_due after update of due_at on rooms_memory_queue for each row execute function test_rooms_memory_due()");
  const listening = await kit.knex.client.acquireConnection();
  listening.on("notification", ({ channel, payload }) => {
    if (channel !== "test_rooms_memory_due") return;
    const [botId, minutes] = payload.split(" ");
    heard.get(botId)?.([botId, Number(minutes)]);
    heard.delete(botId);
  });
  await listening.query("listen test_rooms_memory_due");
  kit.cleanup.after(async () => {
    await listening.query("unlisten test_rooms_memory_due");
    await kit.knex.client.releaseConnection(listening);
    await kit.knex.raw("drop trigger if exists test_rooms_memory_due on rooms_memory_queue");
    await kit.knex.raw("drop function if exists test_rooms_memory_due()");
  });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const garden = await seedChat(kit.knex, { homeId, title: "Garden", people: [anna, ben], bots: [chef], madeBy: anna });
  const home = { context: kit.systemContext("memory refresh test").forWorkspace(homeId) };
  const row = () => kit.knex("rooms_memory_queue").where({ bot_id: chef }).first();
  /** Minutes until the bot's refresh is due, by the database's clock, or null when none is asked for. */
  const dueIn = async () => {
    const { rows: [found] } = await kit.knex.raw("select extract(epoch from due_at - now()) / 60 as minutes from rooms_memory_queue where bot_id = ?", [chef]);
    return found ? Number(found.minutes) : null;
  };
  const digest = () => kit.knex("rooms_memories").where({ bot_id: chef }).first();
  const due = () => kit.records.roomsMemory.ask([{ botId: chef, minutes: 0 }], {}, home);
  const say = (text, { chatId = garden.id, by = "Anna" } = {}) => seedMessage(kit.knex, { homeId, chatId, userId: by === "Ben" ? ben : anna, body: { text, authorName: by } });
  return { kit, homeId, anna, ben, chef, garden, home, row, dueIn, digest, due, say, asked, renewals };
}

// A message whose words alone pass a refresh's threshold (ROOMS_MEMORY_LIMITS.threshold tokens of four characters).
const PAST_THRESHOLD = "We agreed: the tomatoes go in on the fourteenth, the beans a week later, and Ben brings the stakes. "
  .repeat(Math.ceil((ROOMS_MEMORY_LIMITS.threshold * 4) / 100));

test("a public chat's words ask for a refresh: soon past the threshold, else a day after the last", async (context) => {
  const f = await gardenHome(context, async () => "## Garden\n- [Garden · Anna] tomatoes");
  const { say, chef } = f;

  // No digest yet: a few words wait a day; words past the threshold (4,000 tokens, about 16,000 characters) are due now.
  await say("Tomatoes on the fourteenth");
  await f.kit.roomsMemory.noticed(f.homeId, f.garden.id);
  assert.deepEqual(f.asked.pop(), [[chef, ROOMS_MEMORY_LIMITS.dailyMinutes]], "a few words: a day from the ask");
  await say(PAST_THRESHOLD);
  await f.kit.roomsMemory.noticed(f.homeId, f.garden.id);
  assert.deepEqual(f.asked.pop(), [[chef, 0]], "past the threshold, with no digest: now");
  assert.equal((await f.row()).asks, 2, "each ask counts");

  // Refreshed: the asks it ran for are done.
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  assert.equal(await f.row(), undefined, "nothing more asked");
  assert.equal((await f.digest()).text, "## Garden\n- [Garden · Anna] tomatoes");

  // Just refreshed: a few words wait a day from it; past the threshold, the spacing from it (30 minutes).
  await say("And the basil");
  await f.kit.roomsMemory.noticed(f.homeId, f.garden.id);
  assert.deepEqual(f.asked.pop(), [[chef, ROOMS_MEMORY_LIMITS.dailyMinutes]], "a few words after a refresh: a day from it");
  await say(`Then the courgettes. ${PAST_THRESHOLD}`);
  await f.kit.roomsMemory.noticed(f.homeId, f.garden.id);
  assert.deepEqual(f.asked.pop(), [[chef, ROOMS_MEMORY_LIMITS.spacingMinutes]], "past the threshold, just after a refresh: the spacing");

  // A private chat's words never go in a digest: they ask for nothing.
  await f.kit.knex("rooms_memory_queue").where({ bot_id: f.chef }).del();
  const plans = await seedChat(f.kit.knex, { homeId: f.homeId, kind: "private", title: "Plans", people: [f.anna, f.ben], bots: [f.chef] });
  await say("A surprise for Carla ".repeat(20), { chatId: plans.id });
  await f.kit.roomsMemory.noticed(f.homeId, plans.id);
  assert.equal(await f.row(), undefined, "a private chat asks for no refresh");
});

test("a public message asks for its bots' refreshes in the same statements with 1 bot in the room as with 10, whenever each was last refreshed", async (context) => {
  const f = await gardenHome(context, async () => "");
  await f.say("Tomatoes on the fourteenth");
  const counted = () => queriesDuring(f.kit.knex, () => f.kit.roomsMemory.noticed(f.homeId, f.garden.id));
  // The first message of a server's life reads what it keeps for the rest (cached handles); the second is the measure.
  await counted();
  const one = await counted();
  assert.deepEqual((await f.kit.knex("rooms_memory_queue").where({ bot_id: f.chef }).select("asks")).map((row) => row.asks), [2]);

  // Nine more bots in the room, one of which has already read it all: each bot's new words are its own.
  const more = await botsOf(f.kit, f.homeId, f.anna, Array.from({ length: 9 }, (_, index) => `Helper ${index + 1}`));
  const seat = await f.kit.knex("chat_bots").where({ conversation_id: f.garden.id }).max("position as top").first();
  await f.kit.knex("chat_bots").insert(more.map((botId, index) => ({
    workspace_id: f.homeId, conversation_id: f.garden.id, bot_id: botId, position: Number(seat.top) + index + 1, added_by: f.anna
  })));
  const newest = String((await f.kit.knex("messages").where({ conversation_id: f.garden.id }).max("id as id").first()).id);
  // Helper 1 has read the Garden up to its newest message: nothing new for it there.
  await f.kit.records.roomsMemory.saveDigest(more[0], null, { text: "", covers: { [f.garden.id]: newest }, upTo: null, tokens: 0 }, f.home);
  // The others' last refreshes were at different times, so each one's next is due at a different time.
  for (const [index, botId] of more.slice(1).entries()) {
    await f.kit.records.roomsMemory.saveDigest(botId, null, { text: "", covers: {}, upTo: null, tokens: 0 }, f.home);
    await f.kit.knex("rooms_memories").where({ bot_id: botId }).update({ made_at: f.kit.knex.raw("now() - make_interval(mins => ?)", [(index + 1) * 7]) });
  }
  const tens = await counted();
  assert.equal(tens, one, "the same statements");
  const asked = await f.kit.knex("rooms_memory_queue").whereIn("bot_id", [f.chef, ...more]).select("bot_id", "asks");
  assert.deepEqual(
    asked.map((row) => [String(row.bot_id), row.asks]).sort(),
    [[f.chef, 3], ...more.slice(1).map((botId) => [botId, 1])].sort(),
    "every bot with new words is asked, Helper 1, which read them all, not"
  );
});

test("two servers claim one refresh once, and a digest written meanwhile isn't written over", async (context) => {
  const writing = gate();
  const release = gate();
  let writes = 0;
  const f = await gardenHome(context, async () => {
    writes += 1;
    writing.open();
    await release.opened;
    return "## Garden\n- the first server's";
  });
  await f.say("Tomatoes on the fourteenth");
  await f.kit.records.roomsMemory.saveDigest(f.chef, null, { text: "## Garden\n- older", covers: {}, upTo: null, tokens: 3 }, f.home);
  await f.due();

  const first = f.kit.roomsMemory.runner.runOne();
  await writing.opened;
  assert.equal(await f.kit.roomsMemory.runner.runOne(), false, "the second server finds nothing to claim");
  // Meanwhile another digest is written over the one the first server read.
  const read = await f.digest();
  assert.equal(await f.kit.records.roomsMemory.saveDigest(f.chef, Number(read.version), { text: "## Garden\n- written meanwhile", covers: {}, upTo: null, tokens: 3 }, f.home), true);
  assert.equal(await f.kit.records.roomsMemory.saveDigest(f.chef, Number(read.version), { text: "## Garden\n- stale", covers: {}, upTo: null, tokens: 1 }, f.home), false, "one that follows an old version is refused");
  release.open();
  assert.equal(await first, true);
  assert.equal(writes, 1, "written once");
  const kept = await f.digest();
  assert.equal(kept.text, "## Garden\n- written meanwhile", "the first server's digest is refused");
  assert.equal(Number(kept.version), Number(read.version) + 1);
  assert.equal((await f.row()).claimed_by, null, "the first server's lease is given up");
  const next = await f.kit.records.roomsMemory.claim("another server", 60, { context: f.kit.systemContext("memory refresh test") });
  assert.deepEqual(next, { botId: f.chef, workspaceId: f.homeId, asks: 1, attempts: 0, rebuild: false, runId: "another server" }, "and its refresh is due again, from the newer digest");
});

test("a deleted public chat is gone from the digest at once, and from the one made again", async (context) => {
  const inputs = [];
  const f = await gardenHome(context, async (_system, content) => {
    inputs.push(content);
    return content.split("\n").filter((line) => line.startsWith("[")).join("\n");
  });
  const shed = await seedChat(f.kit.knex, { homeId: f.homeId, title: "Shed", people: [f.anna, f.ben], bots: [f.chef], madeBy: f.anna });
  await f.say("Tomatoes on the fourteenth");
  await f.say("The mower's blade is blunt", { chatId: shed.id, by: "Ben" });
  await f.due();
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  assert.match((await f.digest()).text, /Tomatoes[\s\S]*blade|blade[\s\S]*Tomatoes/u, "both chats are remembered");

  await f.kit.chats.remove(shed.id, f.kit.as(f.anna, f.homeId));
  assert.equal((await f.digest()).text, "", "forgotten at once: no turn reads it");
  assert.equal((await f.row()).rebuild, true, "made again from the chats");
  assert.deepEqual(f.asked.pop(), [[f.chef, 0]], "now");
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  assert.match(inputs.at(-1), /There is no earlier memory/u, "from the chats themselves, not the old digest");
  assert.ok(!inputs.at(-1).includes("blade") && !inputs.at(-1).includes("Shed"), "the deleted chat isn't read");
  const remade = await f.digest();
  assert.match(remade.text, /Tomatoes/u);
  assert.ok(!remade.text.includes("blade"), "nor remembered");
  assert.deepEqual(Object.keys(remade.covers), [String(f.garden.id)], "nor kept as read");
});

test("a rebuild is done once: a refresh asked while it runs is an ordinary one, and a failed rebuild is still a rebuild", async (context) => {
  const f = await gardenHome(context, async () => "");
  const queue = f.kit.records.roomsMemory;
  const system = { context: f.kit.systemContext("memory refresh test") };
  const inHome = { context: f.kit.systemContext("memory refresh test").forWorkspace(f.homeId) };
  await queue.ask([{ botId: f.chef, minutes: 0 }], { rebuild: true }, inHome);
  const run = await queue.claim("this server", 60, system);
  assert.equal(run.rebuild, true);
  // A message in a public room asks for a refresh while the rebuild runs: it stays, and isn't a rebuild.
  await queue.ask([{ botId: f.chef, minutes: 0 }], {}, inHome);
  await queue.done(run, system);
  assert.equal((await f.row()).rebuild, false, "the next is made from this digest, not from the chats again");

  await queue.ask([{ botId: f.chef, minutes: 0 }], { rebuild: true }, inHome);
  const failing = await queue.claim("this server", 60, system);
  await queue.failed(failing, new Error("The model is down"), system);
  assert.equal((await f.row()).rebuild, true, "a rebuild that failed is tried again as one");
});

test("on a serving server, a refresh asked for now runs at once, not at its loop's next turn", async (context) => {
  const f = await gardenHome(context, async (_system, content) => content.split("\n").filter((line) => line.startsWith("[")).join("\n"));
  // The loop's own interval runs on a clock the test never moves: only the asked-for refresh can make the digest.
  moduleClock(context, "bots/src/server/roomsMemory.js");
  const loop = f.kit.roomsMemory.runner.start();
  try {
    await f.kit.roomsMemory.runner.runDue();
    const shed = await seedChat(f.kit.knex, { homeId: f.homeId, title: "Shed", people: [f.anna], bots: [f.chef], madeBy: f.anna });
    await f.say("Tomatoes on the fourteenth");
    await f.kit.chats.remove(shed.id, f.kit.as(f.anna, f.homeId));
    await f.kit.drain();
    const remade = await f.digest();
    assert.match(remade.text, /Tomatoes/u, "made again now, before the loop's next turn");
    assert.deepEqual(Object.keys(remade.covers), [String(f.garden.id)]);
  } finally {
    await loop.drain(10000);
  }
});

test("a slow write keeps its lease, renewed past its first end, so no other server takes it over", async (context) => {
  const { lease } = ROOMS_MEMORY_LIMITS;
  // The lease and its renewals pass at their real length on clocks the test moves: the server's beats and its own steady
  // clock (runLease.js, moduleClock), and the database's for this refresh's lease, whose end (claimed_until, read
  // against now()) moves back by each beat's time, as if that time had passed. Each beat comes once the last renewal
  // has reached the database, so a busy machine's slow queries never make the server give the run up.
  const clock = moduleClock(context, "bots/src/server/runLease.js");
  let checked = null;
  // An assertion failing in the writer fails its refresh, which the runner catches: kept here, and thrown after the run.
  let writeFailed = null;
  const f = await gardenHome(context, async () => {
    try {
      return await slowWrite();
    } catch (error) {
      writeFailed = error;
      throw error;
    }
  });
  async function slowWrite() {
    const { knex } = f.kit;
    const queued = () => knex("rooms_memory_queue").where({ bot_id: f.chef });
    const { claimed_until: firstEnd } = await queued().first("claimed_until");
    // Writes on, renewing, until the lease it was first given has run out by the moved clock.
    for (let moved = 0; ;) {
      // A beat's time passes: the lease's end, and the first one's, come a beat nearer.
      moved += lease.heartbeatMs;
      await queued().update({ claimed_until: knex.raw("claimed_until - make_interval(secs => ?)", [lease.heartbeatMs / 1000]) });
      const { rows: [now] } = await knex.raw("select now() > ?::timestamptz - make_interval(secs => ?) as past", [firstEnd, moved / 1000]);
      if (now.past) {
        const { held } = await queued().first(knex.raw("claimed_until > now() as held"));
        checked = { held, other: await f.kit.records.roomsMemory.claim("another server", 60, { context: f.kit.systemContext("memory refresh test") }) };
        break;
      }
      // The beat: its renewal moves the lease's end to a whole lease from now, further than a beat's time ago left it.
      const beats = f.renewals.length;
      await clock.advance(lease.heartbeatMs);
      assert.equal(f.renewals.length, beats + 1, `the beat at ${moved / 1000} s asked for a renewal`);
      assert.equal(await f.renewals.at(-1), true, `the beat at ${moved / 1000} s renewed the lease`);
      const renewed = await queued().where("claimed_until", ">", knex.raw("now() + make_interval(secs => ?)", [lease.seconds - lease.heartbeatMs / 1000])).first();
      assert.notEqual(renewed, undefined, `the beat at ${moved / 1000} s moved the lease's end a whole lease on`);
    }
    return "## Garden\n- slow";
  }
  await f.say("Tomatoes on the fourteenth");
  await f.due();
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  if (writeFailed) throw writeFailed;
  assert.equal(checked.held, true, "the lease was renewed past its first end");
  assert.equal(checked.other, null, "and no other server could claim the refresh");
  assert.equal((await f.digest()).text, "## Garden\n- slow", "the slow write is saved");
});

test("a refresh that fails is tried again later, waiting longer each time", async (context) => {
  let tries = 0;
  const f = await gardenHome(context, async () => {
    tries += 1;
    throw new Error(`The model is down (${tries})`);
  });
  await f.say("Tomatoes on the fourteenth");
  await f.due();
  const waits = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
    const failed = await f.row();
    assert.equal(failed.attempts, attempt);
    assert.equal(failed.claimed_by, null, "its lease is given up");
    assert.equal(failed.last_error, `The model is down (${attempt})`);
    waits.push(Math.round(await f.dueIn()));
    await f.kit.knex("rooms_memory_queue").where({ bot_id: f.chef }).update({ due_at: f.kit.knex.fn.now() });
  }
  assert.deepEqual(waits, [1, 2, 4], "1, 2, then 4 minutes");
  // After six failures the doubling would reach 64 minutes: the wait stops at an hour.
  await f.kit.knex("rooms_memory_queue").where({ bot_id: f.chef }).update({ attempts: 6 });
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  assert.equal(Math.round(await f.dueIn()), 60, "never more than 60 minutes");
  assert.equal(await f.digest(), undefined, "no digest is written by a failed refresh");
});

test("forgetting costs the same for one bot as for many", async (context) => {
  const f = await gardenHome(context, async () => "## Garden");
  const [shopper, ...many] = await botsOf(f.kit, f.homeId, f.anna, ["Shopper", "Cleaner", "Gardener", "Tutor", "Planner", "Driver", "Banker", "Cook"]);
  const forgetting = (botIds) => queriesDuring(f.kit.knex, () => f.kit.roomsMemory.forget({ botIds }, f.kit.as(f.anna, f.homeId)));
  // The first forgetting of a run also loads what the records read once (their resources' columns), so it isn't counted.
  await forgetting([f.chef]);
  const one = await forgetting([shopper]);
  const seven = await forgetting(many);
  assert.equal(seven, one, `${one} statements for one bot, ${seven} for seven`);
  const all = [f.chef, shopper, ...many];
  const rows = await f.kit.knex("rooms_memory_queue").whereIn("bot_id", all);
  assert.equal(rows.length, 9);
  assert.ok(rows.every((row) => row.rebuild), "each is made again from the chats");
  assert.equal((await f.kit.knex("rooms_memories").whereIn("bot_id", all).where({ text: "" })).length, 9, "and emptied at once");
});

test("an archived bot keeps what it remembers, and remembers nothing new until it's back", async (context) => {
  let writes = 0;
  const f = await gardenHome(context, async () => {
    writes += 1;
    return "## Garden\n- remembered";
  });
  await f.say("Tomatoes on the fourteenth");
  await f.due();
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
  assert.equal(writes, 1);
  await f.kit.knex("bots").where({ id: f.chef }).update({ archived_at: f.kit.knex.fn.now() });
  await f.say("Ben bought the stakes", { by: "Ben" });
  await f.due();
  assert.equal(await f.kit.roomsMemory.runner.runOne(), true, "its refresh is taken");
  assert.equal(writes, 1, "and nothing is written");
  assert.equal(await f.row(), undefined, "nor asked again");
  assert.equal((await f.digest()).text, "## Garden\n- remembered", "what it remembered is kept");
});

// A digest's rules are the same for every bot of every home (D-274): two homes' refreshes start with the same system text,
// byte for byte, and ask to be routed together under the rooms memory's own key. The digest's writer is the bots' own
// model, on a stand-in provider (a fetch that keeps each request body).
test("two homes' digests are written under one key of their own, after the same system text", async (context) => {
  const sent = [];
  installFetch(context, async (_input, init) => {
    sent.push(JSON.parse(init.body));
    const content = `## Garden\n- [Garden · Anna] digest ${sent.length}`;
    return Response.json({ id: `stand-in-${sent.length}`, object: "chat.completion", created: 1, model: "stand-in", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
  const model = createChatModel(testServerEnv({ AI_ECONOMY_PROVIDER: "deepinfra", AI_ECONOMY_API_KEY: "stand-in-key" }));
  const write = (system, content) => generateOnce({ model, system, messages: [{ role: "user", content }] });
  for (const words of ["Tomatoes on the fourteenth", "The beans a week later"]) {
    const f = await gardenHome(context, write);
    await f.say(words);
    await f.due();
    assert.equal(await f.kit.roomsMemory.runner.runOne(), true);
    assert.match((await f.digest()).text, /^## Garden\n- \[Garden · Anna\] digest \d$/u);
  }
  assert.equal(sent.length, 2, "one digest for each home");
  const [first, second] = sent;
  assert.equal(first.messages[0].role, "system", "the digest's rules come first");
  assert.equal(second.messages[0].content, first.messages[0].content, "the same system text for both homes, byte for byte");
  assert.match(first.prompt_cache_key, /^mercbot-rooms-memory-[0-9a-f]{24}$/u);
  assert.equal(second.prompt_cache_key, first.prompt_cache_key, "one key for both homes");
  assert.match(JSON.stringify(first.messages.slice(1)), /Tomatoes on the fourteenth/u);
  assert.match(JSON.stringify(second.messages.slice(1)), /The beans a week later/u);
});
