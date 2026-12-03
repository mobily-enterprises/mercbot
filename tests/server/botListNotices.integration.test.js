import assert from "node:assert/strict";
import test from "node:test";
import { createBotList } from "../../packages/bots/src/server/botList.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Everyone in a home hears of its bots changing (botList.js tellHome): a team's eight new bots at once (botTeams.js,
// PLAN_LIMITS.bots) are told in the statements one bot is, through the notices every server listens to.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("everyone in the home hears of 8 bots made at once in the statements one bot takes, each of them told of each", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people } = await homeOfPeople(kit, ["Ada", "Ben", "Cy"]);
  const bots = await botsOf(kit, homeId, people[0], Array.from({ length: 8 }, (_, index) => `Helper ${index}`));
  const notices = createNotices({ knex: kit.knex });
  context.after(() => notices.close());
  const heard = [];
  const listening = {
    ...notices,
    publishEach: async (topic, keys, event) => {
      heard.push(...keys.map((key) => `${key}:${event.botId}`));
      return notices.publishEach(topic, keys, event);
    },
    publishMany: async (topic, news) => {
      heard.push(...news.flatMap(({ keys, event }) => keys.map((key) => `${key}:${event.botId}`)));
      return notices.publishMany(topic, news);
    }
  };
  const list = createBotList({ records: kit.records, apps: { apps: { builder: async () => null } }, notices: listening });
  const as = memberOptions({ userId: people[0], homeId });

  const one = await queriesDuring(kit.knex, () => list.tellHome(bots.slice(0, 1), "created", as));
  heard.length = 0;
  const eight = await queriesDuring(kit.knex, () => list.tellHome(bots, "created", as));

  assert.equal(one, 2, "the home's members read once, and one notice statement");
  assert.equal(eight, one);
  assert.deepEqual(heard.sort(), people.flatMap((person) => bots.map((bot) => `${person}:${bot}`)).sort());
});
