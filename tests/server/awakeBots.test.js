import assert from "node:assert/strict";
import test from "node:test";
import { AWAKE_MS, awakeBots, wakesBot } from "../../packages/bots/src/shared/awake.js";
import { addressedBots } from "../../packages/bots/src/server/addressedBots.js";

// A bot awake in a chat whose bots don't join in (D-174): its reply to a person keeps it listening for AWAKE_MS, as if
// the switch were on, and who a message is for follows.

const NOW = Date.parse("2026-12-01T10:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const reply = (id, botId, at, body = {}) => ({ id, role: "bot", authorBotId: botId, createdAt: at, body: { text: "Sure.", answers: 1, ...body } });

test("a bot's reply to a person wakes it for AWAKE_MS; a reply to a bot, a hand-back, a routine's or a discussion's doesn't", () => {
  assert.equal(AWAKE_MS, 30 * 60 * 1000);
  assert.deepEqual([...awakeBots([reply(1, "7", ago(AWAKE_MS - 1000))], NOW)], ["7"]);
  assert.deepEqual([...awakeBots([reply(1, "7", ago(AWAKE_MS))], NOW)], [], "exactly 30 minutes on, asleep");
  assert.deepEqual([...awakeBots([reply(1, "7", ago(AWAKE_MS + 60000)), reply(2, "7", ago(60000))], NOW)], ["7"], "the latest reply counts");
  for (const body of [{ answers: 0 }, { answersBot: true }, { handBack: true }, { routine: "3" }, { discussion: "4" }]) {
    assert.equal(wakesBot(reply(1, "7", ago(1000), body)), false, JSON.stringify(body));
  }
  assert.equal(wakesBot({ id: 1, role: "user", authorUserId: "2", createdAt: ago(1000), body: { answers: 1 } }), false);
});

test("off, a message that calls no bot reaches only the awake bots, each deciding; the one the person talks with answers", () => {
  const bots = [{ bot_id: "7", name: "Twiddle" }, { bot_id: "8", name: "Chorus" }];
  const people = [{ user_id: "1", name: "Pat" }, { user_id: "2", name: "Kim" }];
  const message = { authorUserId: "1", body: { text: "and for Saturday?" } };
  assert.deepEqual(addressedBots(message, { people, bots }), [], "none awake: as before");
  assert.deepEqual(addressedBots(message, { people, bots, awake: new Set(["7"]) }), [{ ...bots[0], mayPass: true }], "awake: decides");
  assert.deepEqual(addressedBots(message, { people, bots, awake: new Set(["7"]), talkingWith: "7" }), [bots[0]], "carried on: answers");
  assert.deepEqual(addressedBots(message, { people, bots, awake: new Set(), talkingWith: "7" }), [], "asleep: not even the one talked with");
  const called = { authorUserId: "1", body: { text: "Chorus, what do you think?" } };
  assert.deepEqual(addressedBots(called, { people, bots, awake: new Set(["7"]) }), [bots[1]], "a call is for Chorus alone: Twiddle stays out (D-193)");
  assert.deepEqual(addressedBots({ authorUserId: "1", body: { text: "@Chorus nice work" } }, { people, bots, joinIn: true, talkingWith: "7" }), [bots[1]],
    "on too, a typed @Name calls that bot and the one talked with stays out");
  assert.deepEqual(addressedBots({ ...message, body: { text: "Kim, and for Saturday?" } }, { people, bots, awake: new Set(["7"]), talkingWith: "7" }),
    [{ ...bots[0], mayPass: true }], "turning to a person: the awake bot decides instead of answering");
  const archived = [...bots, { bot_id: "9", name: "Bo", archived_at: "2026-11-30" }];
  assert.deepEqual(addressedBots({ ...message, body: { text: "Bo, are you there? <@bot:9>" } }, { people, bots: archived, joinIn: true, talkingWith: "7" }),
    [{ ...bots[0], mayPass: true }, { ...bots[1], mayPass: true }], "calling an archived bot isn't carried on: the others decide, on or off");
});
