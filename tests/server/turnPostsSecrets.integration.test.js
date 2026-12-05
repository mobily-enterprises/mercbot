import assert from "node:assert/strict";
import test from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// D-263: a Vault value a bot read never shows in what it posts. Every card and line a turn posts passes one place
// (botReplies.js), where the values the turn opened, once, are blanked out of their words: the reply, a question card
// and its answers, a draft's subject and text. When the Vault can't be read, the reply is held back with a sorry, and
// the turn's cards and lines with words aren't posted. Against the disposable test database, with a scripted reply.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const VALUE = "Zebra-Quartz-77";

/** Pat's bot in Pat's direct chat, over a Vault whose values `openSecrets` gives; its reply asks a question and drafts. */
async function setup(context, openSecrets) {
  const kit = await startChatTurns(context, {
    checkClaims: null,
    account: { openSecrets },
    reply: async (_bot, _history, tools) => {
      await tools.askWithOptions.execute({ question: `Use ${VALUE} for the bank?`, options: [VALUE, "Another one"] });
      await tools.showDraft.execute({ to: "sam@example.com", subject: `Wi-Fi ${VALUE}`, text: `Hi Sam,\n\nIt's ${VALUE}.\n\nPat` });
      const text = `I asked, and drafted it with ${VALUE}.`;
      return { text, transcript: [{ role: "assistant", content: [{ type: "text", text }] }] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Bot"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const as = kit.as(pat, homeId);
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Send Sam the Wi-Fi password" }, as);
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
  await kit.drain(10000);
  const posted = await kit.knex("messages").where({ conversation_id: chat, role: "bot" }).whereNot({ kind: "event" }).orderBy("id").select("kind", "body");
  return posted.map(({ kind, body }) => [kind, body]);
}

test("every card and line a turn posts has the Vault's values blanked out, the Vault opened once for the turn", async (context) => {
  let opened = 0;
  const posted = await setup(context, async () => {
    opened += 1;
    return [VALUE];
  });
  const byKind = Object.fromEntries(posted);
  assert.deepEqual(posted.map(([kind]) => kind), ["text", "choice", "draft"]);
  assert.equal(byKind.text.text, "I asked, and drafted it with •••.");
  assert.deepEqual([byKind.choice.question, byKind.choice.options], ["Use ••• for the bank?", ["•••", "Another one"]]);
  assert.deepEqual([byKind.draft.subject, byKind.draft.text, byKind.draft.to], ["Wi-Fi •••", "Hi Sam,\n\nIt's •••.\n\nPat", "sam@example.com"]);
  assert.equal(opened, 1);
});

test("a turn whose Vault values can't be read holds its reply back and posts none of its cards with words", async (context) => {
  context.mock.method(console, "warn", () => {});
  const posted = await setup(context, async () => {
    throw Object.assign(new Error("The Vault's key keeper isn't answering."), { code: "account_vault_keeper_missing" });
  });
  assert.deepEqual(posted.map(([kind, body]) => [kind, body.text]), [
    ["text", "I can't show my reply just now: the home's Vault didn't answer, so I couldn't make sure no saved password is in it. Ask me again in a moment."]
  ]);
});
