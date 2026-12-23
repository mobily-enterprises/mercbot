import assert from "node:assert/strict";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { KNOWLEDGE_LIMITS, createBotKnowledge } from "../../packages/bots/src/server/botKnowledge.js";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { testBot } from "../support/homes.mjs";
import { fileReads } from "../support/fileReads.mjs";

// What a bot may know in all (D-107: 10,000,000 characters, KNOWLEDGE_LIMITS.bot) holds for a file too. A file's text
// is known only once the indexer has read it, so it's counted then, with what the bot already knows, and a file past it
// fails with what to do, having written no parts; pasted text is counted as it's added (botKnowledge.integration).

test("Knowledge: a file whose text would take a bot past what it may know in all fails with what to do; one that fits is read", async (context) => {
  const knex = await connectTestDatabase();
  const pat = (await knex("users").orderBy("id").first()).id;
  const bot = await testBot(knex, pat, { name: `Archivist ${Date.now()}` });
  const dir = await tempFolder(context, "mercbot-knowledge-total-");
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  const parts = await startBotParts(knex, context);
  // The bot's files from the test's folder: /files/bot/Knowledge/<name> is <name> there.
  const files = {
    store: {
      botPlace: (place) => ({ ...place, kind: "bot" }),
      ...fileReads(async (_place, virtualPath) => {
        const real = path.join(dir, path.basename(virtualPath));
        return { real, stat: await stat(real) };
      })
    },
    apps: { textOf: async () => null }
  };
  const knowledge = createBotKnowledge({ records: parts.records, files, meter: parts.meter, env: testServerEnv(), systemContext: parts.systemContext });
  const as = memberOptions({ userId: String(pat), homeId: String(bot.workspace_id) });
  // Ten characters short of all a bot may know.
  await knex("bot_knowledge").insert({
    workspace_id: bot.workspace_id, bot_id: bot.id, title: "Book", kind: "text", text: "A book.", chars: KNOWLEDGE_LIMITS.bot - 10, state: "ready"
  });
  await writeFile(path.join(dir, "Eleven.txt"), "Bread: $5.0");
  await writeFile(path.join(dir, "Ten.txt"), "Milk: $2.0");
  await knowledge.add(bot.id, { file: "/files/bot/Knowledge/Eleven.txt" }, as);
  await knowledge.indexer.runDue();

  const eleven = await knex("bot_knowledge").where({ bot_id: bot.id, title: "Eleven.txt" }).first();
  assert.deepEqual([eleven.state, eleven.problem, eleven.chars], [
    "failed",
    "This file has 11 characters of text, and with what the bot already knows that would make 10,000,001, past the " +
      "10,000,000 a bot can know in all. Remove something it no longer needs, then Try again.",
    0
  ]);
  assert.equal((await knex("bot_knowledge_parts").where({ knowledge_id: eleven.id })).length, 0, "none of it is known");

  await knex("bot_knowledge").where({ id: eleven.id }).del();
  await knowledge.add(bot.id, { file: "/files/bot/Knowledge/Ten.txt" }, as);
  await knowledge.indexer.runDue();
  const ten = await knex("bot_knowledge").where({ bot_id: bot.id, title: "Ten.txt" }).first();
  assert.deepEqual([ten.state, ten.problem, ten.chars], ["ready", null, 10], "exactly all a bot may know is read");
});
