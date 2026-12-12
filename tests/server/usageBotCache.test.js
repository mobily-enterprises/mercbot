import assert from "node:assert/strict";
import test from "node:test";
import { createWhoFor } from "../../packages/account/src/server/usage.js";

// Who a piece of work is for (usage.js createWhoFor): each bot's maker, home and name is read once every 10 minutes,
// for at most 2,000 bots, the one read longest ago dropped first, so a busy server's calls don't each read their bot.

const MINUTE = 60 * 1000;

/** A directory of bots whose reads are counted, each bot in home 3 and named after its id, on a clock the test moves. */
function counted() {
  const reads = [];
  const clock = { at: Date.parse("2026-12-12T12:00:00Z") };
  const directory = {
    botMaker: async (botId) => {
      reads.push(botId);
      return { madeBy: "1", workspaceId: "3", name: `Bot ${botId}` };
    }
  };
  const whoFor = createWhoFor(directory, {}, () => new Date(clock.at));
  return { reads, clock, whoFor };
}

test("a bot is read once for its calls within 10 minutes, and read again at 10 minutes", async () => {
  const { reads, clock, whoFor } = counted();
  assert.deepEqual(await whoFor({ botId: "7", userId: "5" }), { workspaceId: 3, userId: "5", botId: "7", botName: "Bot 7" });
  clock.at += 10 * MINUTE - 1;
  assert.deepEqual(await whoFor({ botId: "7" }), { workspaceId: 3, userId: null, botId: "7", botName: "Bot 7" });
  assert.deepEqual(reads, ["7"], "read once within 10 minutes");
  clock.at += 1;
  await whoFor({ botId: "7" });
  assert.deepEqual(reads, ["7", "7"], "read again at 10 minutes");
});

test("a server keeps 2,000 bots at most: past that, the bot read longest ago is read again", async () => {
  const { reads, whoFor } = counted();
  for (let id = 1; id <= 2001; id += 1) await whoFor({ botId: String(id) });
  assert.equal(reads.length, 2001);
  await whoFor({ botId: "2001" });
  assert.equal(reads.length, 2001, "the newest is still kept");
  await whoFor({ botId: "1" });
  assert.deepEqual(reads.slice(2001), ["1"], "the first was dropped for the 2,001st, and is read again");
});
