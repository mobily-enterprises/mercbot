import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { setTestSettings } from "../support/testEnv.mjs";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { memberOptions, startBotRecordsWithAccount } from "../support/botRecords.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A Vault card adds a secret, which is sealed with the vault key (D-263).
setTestSettings({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });

// What a bot may use in a chat (D-112, R4): everything connected to the home, and the home's Vault, in any chat, as the
// person who asked; the cards it makes are theirs alone to answer. Against the disposable test database, a scripted
// reply in place of the model and a stand-in for the home's connected accounts.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/**
 * The home's connected accounts as integrations answers them: Pat's Gmail and Kim's Outlook, for `people` ([Pat, Kim],
 * filled in once they exist). Who each call is for is kept: the person a turn's reader acts for.
 */
function homeAccounts(people) {
  const askedFor = [];
  const accountsOf = ([pat, kim]) => [
    { id: "1", pluginId: "gmail", label: "pat@example.org", name: "", status: "connected", userId: pat },
    { id: "2", pluginId: "outlook", label: "kim@example.org", name: "", status: "connected", userId: kim }
  ];
  return {
    askedFor,
    integrations: {
      reachableAccounts: async (call, filters = {}) => {
        askedFor.push(String(resolveAuditActorId(call.context) ?? ""));
        return accountsOf(people).filter((entry) => !filters.pluginIds || filters.pluginIds.includes(entry.pluginId));
      },
      toolSwitches: async (call) => {
        askedFor.push(String(resolveAuditActorId(call.context) ?? ""));
        return { skip: {}, removed: [], turnedOff: [], connected: ["gmail", "outlook"] };
      },
      namesOf: async (userIds) => new Map(userIds.map((id) => [id, id === people[0] ? "Pat" : "Kim"])),
      appName: (id) => ({ gmail: "Gmail", outlook: "Outlook" })[id] || id
    }
  };
}

test("in a chat with others, the bot uses the home's accounts for whoever asked, and only they answer its cards", async (context) => {
  const people = [];
  const states = [];
  const reach = homeAccounts(people);
  const kit = await startChatTurns(context, {
    integrations: reach.integrations,
    reply: async (_bot, _history, tools, state, prompt) => {
      states.push(state);
      if (prompt) return { text: "Noted.", transcript: [] };
      await tools.askWithOptions.execute({ question: "Which day suits?", options: ["Monday", "Tuesday"] });
      return { text: "Which day?", transcript: [] };
    }
  });
  const made = await homeOfPeople(kit, ["Pat", "Kim"]);
  people.push(...made.people);
  const [pat, kim] = people;
  const [ada] = await botsOf(kit, made.homeId, pat, ["Ada"]);
  const { id: chat } = await seedChat(kit.knex, { homeId: made.homeId, kind: "private", people: [pat, kim], bots: [ada] });
  const as = (person) => kit.as(person, made.homeId);

  const sent = await kit.turns.chat.sendMessage(chat, { text: "Ada, book us a meeting" }, as(kim));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as(kim));
  await kit.drain();

  assert.deepEqual(reach.askedFor, [kim, kim], "the turn's two reads of the home's connected apps are both for Kim, who asked");
  const [state] = states;
  assert.match(state, /Gmail: pat@example\.org \(connected by Pat\)/u, "the home's accounts, Pat's too, in a private chat (R4)");
  assert.match(state, /Outlook: kim@example\.org \(connected by them\)/u);
  assert.match(state, /Who you're working for now: Kim\. Cards you make are for Kim, and only Kim can answer them\./u);

  // The card is Kim's: Pat can't answer it, Kim can.
  const card = await kit.knex("messages").where({ conversation_id: chat, kind: "choice" }).orderBy("id", "desc").first();
  assert.deepEqual(card.body.for, { id: kim, name: "Kim" });
  await assert.rejects(kit.turns.chat.answerChoice(chat, String(card.id), ["Monday"], as(pat)), { statusCode: 403, code: "bots_waiting_for_other" });
  const answered = await kit.turns.chat.answerChoice(chat, String(card.id), ["Monday"], as(kim));
  assert.equal(answered.messages.find((message) => message.id === String(card.id))?.body.chosen, "Monday");
});

test("in a chat with others, codes and coding are offered, and a sign-in on the chat's computer posts one line (D14)", async (context) => {
  const offered = [];
  const noted = [];
  const kit = await startChatTurns(context, {
    computer: {
      status: async () => null,
      code: async () => ({ tools: [{ id: "claude-code", label: "Claude Code", installed: true, signedIn: true }], run: null }),
      noteSignIn: async (computerId, note) => {
        noted.push([computerId, note]);
      }
    },
    reply: async (_bot, _history, tools) => {
      offered.push(...["startSignIn", "fillSignInCode", "startCoding"].filter((name) => name in tools));
      // Twice in one turn: the chat hears it once.
      await tools.connectCodingAccount.execute({ tool: "claude-code" });
      await tools.connectCodingAccount.execute({ tool: "claude-code" });
      return { text: "Claude Code is ready.", transcript: [] };
    }
  });
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, people: [pat, kim], bots: [ada] });
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Ada, get the coding tool ready" }, kit.as(kim, homeId));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, kit.as(kim, homeId));
  await kit.drain();

  assert.deepEqual(offered, ["startSignIn", "fillSignInCode", "startCoding"], "Kim's own turn in a chat with Pat");
  const computer = chatBotIds.get(ada);
  assert.deepEqual(noted, [[computer, { label: "Claude Code", kind: "coding" }], [computer, { label: "Claude Code", kind: "coding" }]], "the computer of Ada's seat in this chat");
  // The line names what was signed in to (D-112 rule 3's line, as amended on 3 Dec 2026).
  const line = "Signed in to Claude Code on this chat's computer. Everyone who can open this chat can use it.";
  const lines = await kit.knex("messages").where({ conversation_id: chat, kind: "event" }).whereRaw("body->>'text' = ?", [line]);
  assert.equal(lines.length, 1, "one line a turn");
  assert.equal(lines[0].body.detail, line);
});

test("the Vault is the home's: everyone in it reads its items, and its owners and admins change them (D-263)", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat, kim, lee] } = await homeOfPeople(kit, ["Pat", "Kim", "Lee"]);
  const { account } = await startBotRecordsWithAccount(kit.knex, kit.cleanup);
  const as = (person, permissions = []) => memberOptions({ userId: person, homeId, permissions });
  const owner = as(pat, ["workspace.settings.update"]);
  const admin = as(lee, ["workspace.settings.update"]);

  const { item } = await account.addVaultItem({ kind: "contact", data: { label: "Office", fullName: "Front desk" } }, admin);
  assert.equal(item.madeBy, lee);
  assert.deepEqual((await account.vault({}, as(kim))).items.map((entry) => entry.id), [item.id], "Kim reads Lee's item: it's the home's");
  await assert.rejects(account.addVaultItem({ kind: "contact", data: { fullName: "Courier" } }, as(kim)), { statusCode: 403, code: "account_vault_manage_forbidden" });
  await assert.rejects(account.deleteVaultItem(item.id, as(kim)), { statusCode: 403, code: "account_vault_manage_forbidden" });
  assert.deepEqual(await account.deleteVaultItem(item.id, owner), { deleted: item.id }, "an owner deletes anyone's");
  assert.deepEqual((await account.vault({}, as(kim))).items, []);
  // Another home's Vault is another home's.
  const other = await homeOfPeople(kit, ["Sam"]);
  await account.addVaultItem({ kind: "contact", data: { fullName: "Elsewhere" } }, memberOptions({ userId: other.people[0], homeId: other.homeId, permissions: ["workspace.settings.update"] }));
  assert.deepEqual((await account.vault({}, as(kim))).items, []);
});

test("a Vault card's item is added once, by an owner or admin, and the card then shows it (D-263)", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat, kim], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "vault_item", botId: ada, body: { kind: "secret", label: "Office Wi-Fi", status: "asking" } });
  const member = memberOptions({ userId: kim, homeId });
  const owner = memberOptions({ userId: pat, homeId, permissions: ["workspace.settings.update"] });
  const data = { name: "Office Wi-Fi", value: "Purple-Llama-9" };

  await assert.rejects(kit.turns.chat.settleVaultCard(chat, card, { data }, member), { statusCode: 403, code: "account_vault_manage_forbidden" });
  assert.equal((await kit.knex("messages").where({ id: card }).first("body")).body.status, "asking", "a refused add leaves the card asking");
  const added = await kit.turns.chat.settleVaultCard(chat, card, { data }, owner);
  assert.deepEqual([added.item.kind, added.item.label], ["secret", "Office Wi-Fi"]);
  assert.deepEqual((await kit.knex("messages").where({ id: card }).first("body")).body, { kind: "secret", label: "Office Wi-Fi", status: "added", itemId: added.item.id });
  await assert.rejects(kit.turns.chat.settleVaultCard(chat, card, { data }, owner), { statusCode: 409, code: "bots_vault_card_closed" });
  assert.equal(await kit.knex("vault_items").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 1);
});

test("a Vault card added by two owners at once adds its item once: the other is told the card was dealt with (D-263, D-15)", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat, lee] } = await homeOfPeople(kit, ["Pat", "Lee"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat, lee], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "vault_item", botId: ada, body: { kind: "secret", label: "Office Wi-Fi", status: "asking" } });
  const managing = (person) => memberOptions({ userId: person, homeId, permissions: ["workspace.settings.update"] });
  const settled = await Promise.allSettled([pat, lee].map((person) =>
    kit.turns.chat.settleVaultCard(chat, card, { data: { name: "Office Wi-Fi", value: `Wi-Fi of ${person}` } }, managing(person))));

  assert.deepEqual(settled.map((outcome) => outcome.status).sort(), ["fulfilled", "rejected"]);
  const refused = settled.find((outcome) => outcome.status === "rejected").reason;
  assert.deepEqual([refused.statusCode, refused.code, refused.message], [409, "bots_vault_card_closed", "That card has already been dealt with."]);
  const added = settled.find((outcome) => outcome.status === "fulfilled").value.item;
  assert.deepEqual((await kit.knex("vault_items").where({ workspace_id: homeId }).select("id")).map((row) => String(row.id)), [String(added.id)]);
  assert.deepEqual((await kit.knex("messages").where({ id: card }).first("body")).body, { kind: "secret", label: "Office Wi-Fi", status: "added", itemId: added.id });
});

test("a Vault card in a private chat is answered only by its people: an owner outside it is refused and adds nothing (D-263)", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, kim, ["Ada"]);
  const { id: room } = await seedChat(kit.knex, { homeId, kind: "private", people: [kim], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: room, kind: "vault_item", botId: ada, body: { kind: "secret", label: "Kim's key", status: "asking" } });
  const outsider = memberOptions({ userId: pat, homeId, permissions: ["workspace.settings.update"] });
  await assert.rejects(kit.turns.chat.settleVaultCard(room, card, { data: { name: "Kim's key", value: "Stolen-1" } }, outsider), { statusCode: 404 });
  assert.equal((await kit.knex("messages").where({ id: card }).first("body")).body.status, "asking");
  assert.equal(await kit.knex("vault_items").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 0);
});

test("a card that names nobody is answered only in a person's own chat with its bot, by them", async (context) => {
  const kit = await startChatTurns(context, { reply: async () => ({ text: "Noted.", transcript: [] }) });
  const made = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [pat, kim] = made.people;
  const [ada] = await botsOf(kit, made.homeId, pat, ["Ada"]);
  const as = (person) => kit.as(person, made.homeId);
  const question = { question: "Which day suits?", options: ["Monday", "Tuesday"], multi: false, chosen: null };
  const { id: room } = await seedChat(kit.knex, { homeId: made.homeId, kind: "private", people: [pat, kim], bots: [ada] });
  const inRoom = await seedMessage(kit.knex, { homeId: made.homeId, chatId: room, kind: "choice", botId: ada, body: question });
  for (const person of [pat, kim]) {
    await assert.rejects(kit.turns.chat.answerChoice(room, inRoom, ["Monday"], as(person)), { statusCode: 403, code: "bots_card_not_yours" });
  }
  const form = await seedMessage(kit.knex, { homeId: made.homeId, chatId: room, kind: "secure_form", botId: ada, body: { form: "code", site: "example.org", status: "pending" } });
  await assert.rejects(kit.turns.chat.settleSecureForm(room, form, { action: "close" }, as(pat)), { statusCode: 403, code: "bots_card_not_yours" });
  const draft = await seedMessage(kit.knex, { homeId: made.homeId, chatId: room, kind: "draft", botId: ada, body: { text: "Hi", to: "kim@example.org", status: "pending" } });
  await assert.rejects(kit.turns.chat.settleDraft(room, draft, { action: "discard" }, as(pat)), { statusCode: 403, code: "bots_card_not_yours" });
  const handover = await seedMessage(kit.knex, { homeId: made.homeId, chatId: room, kind: "handover", botId: ada, body: { task: "Sign in", status: "pending" } });
  await assert.rejects(kit.turns.chat.settleHandover(room, handover, "skipped", as(pat)), { statusCode: 403, code: "bots_card_not_yours" });
  assert.deepEqual(
    (await kit.knex("messages").whereIn("id", [inRoom, form, draft, handover]).orderBy("id")).map((row) => ("chosen" in row.body ? row.body.chosen : row.body.status)),
    [null, "pending", "pending", "pending"],
    "nothing was answered"
  );

  // Pat's own chat with Ada: the card is his to answer.
  const { id: own } = await seedChat(kit.knex, { homeId: made.homeId, direct: { userId: pat, botId: ada } });
  const mine = await seedMessage(kit.knex, { homeId: made.homeId, chatId: own, kind: "choice", botId: ada, body: question });
  const answered = await kit.turns.chat.answerChoice(own, mine, ["Monday"], as(pat));
  assert.equal(answered.messages.find((message) => message.id === mine)?.body.chosen, "Monday");
});

test("a message's client id finds only its author's own message: another person's same id is a message of their own", async (context) => {
  const kit = await startChatTurns(context, { reply: async () => ({ text: "Noted.", transcript: [] }) });
  const made = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [pat, kim] = made.people;
  const as = (person) => kit.as(person, made.homeId);
  const { id: room } = await seedChat(kit.knex, { homeId: made.homeId, kind: "private", people: [pat, kim] });
  const pats = await kit.turns.chat.sendMessage(room, { text: "Pat's secret plan", clientId: "same-id" }, as(pat));
  const kims = await kit.turns.chat.sendMessage(room, { text: "Kim's hello", clientId: "same-id" }, as(kim));
  assert.deepEqual(kims.messages.map((message) => message.body.text), ["Kim's hello"]);
  assert.notEqual(kims.messages[0].id, pats.messages[0].id);
  // Pat's retry still finds Pat's own message, once.
  const again = await kit.turns.chat.sendMessage(room, { text: "Pat's secret plan", clientId: "same-id" }, as(pat));
  assert.deepEqual(again.messages.map((message) => message.id), [pats.messages[0].id]);
  assert.deepEqual(
    (await kit.knex("messages").where({ conversation_id: room, role: "user" }).orderBy("id")).map((row) => [String(row.author_user_id), row.body.text]),
    [[String(pat), "Pat's secret plan"], [String(kim), "Kim's hello"]]
  );
});
