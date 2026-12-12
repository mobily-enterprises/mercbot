import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// What's on a person's screen comes from their page with a message to an app's bot (D-147); the server cleans it again,
// never trusting the page, before keeping it on the message. On the test database; no reply is asked for.

test("a page's snapshot of a list of 25 rows is kept on the message with its first 20, and what isn't a snapshot's part is dropped", async (context) => {
  const kit = await startChatTurns(context, { checkClaims: null, activity: async () => ({ status: "", emoji: null }) });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [coach] = await botsOf(kit, homeId, pat, ["Coach"]);
  const as = memberOptions({ userId: pat, homeId });
  const chat = await kit.records.chats.appBotChat({ appId: "a_shop", botId: coach, title: "Shopping list" }, as);
  const rows = Array.from({ length: 25 }, (_, index) => `Item ${index + 1}`);
  const snapshot = {
    app: { name: "Shopping list", slug: "shopping-list" },
    screen: { key: "list", title: "List" },
    lists: [{ name: "items", table: "List items", total: 25, rows }],
    script: "<script>alert(1)</script>"
  };

  const sent = await kit.turns.chat.sendMessage(chat.id, { text: "What's left?", snapshot }, as);

  const { body } = await kit.knex("messages").where({ id: sent.messages.at(-1).id }).first("body");
  assert.deepEqual(body.snapshot, {
    app: { name: "Shopping list", slug: "shopping-list" },
    screen: { key: "list", title: "List" },
    params: {},
    forms: [],
    shown: [],
    lists: [{ name: "items", table: "List items", total: 25, rows: rows.slice(0, 20) }]
  });
});
