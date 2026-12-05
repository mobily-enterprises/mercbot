import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { setTestSettings } from "../support/testEnv.mjs";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A Vault card adds a secret, which is sealed with the vault key (D-263).
setTestSettings({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });

// The security pass's tries at a card's answer (D-263, R4): a press that names another chat's card, a card of another
// kind, one already shown, another home's owner, or a kind of its own, and a secure form pressed by someone it isn't for.
// Each is refused before anything is added or typed, and the card stays as it was. Against the disposable test database.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const CLOSED = Object.freeze({ statusCode: 409, code: "bots_vault_card_closed", message: "That card has already been dealt with." });
const DATA = Object.freeze({ name: "Office Wi-Fi", value: "Purple-Llama-9" });
const ASKING = Object.freeze({ kind: "secret", label: "Office Wi-Fi", status: "asking" });

/** A home of Pat (owner) and Kim (member) with the bot Ada, the Vault cards' chats, and what to read back. */
async function homeWithCards(context, options = {}) {
  const kit = await startChatTurns(context, options);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const owner = memberOptions({ userId: pat, homeId, permissions: ["workspace.settings.update"] });
  const bodyOf = async (id) => (await kit.knex("messages").where({ id }).first("body")).body;
  const vaultItems = async () => Number((await kit.knex("vault_items").where({ workspace_id: homeId }).count("* as n").first()).n);
  return { kit, homeId, pat, kim, ada, owner, bodyOf, vaultItems };
}

test("a Vault card is added only through its own chat: named through another chat it's refused, and stays asking", async (context) => {
  const { kit, homeId, pat, kim, ada, owner, bodyOf, vaultItems } = await homeWithCards(context);
  // Kim's private chat with Ada, which Pat can't open, holds the card; Pat presses it through a chat Pat can open.
  const { id: kims } = await seedChat(kit.knex, { homeId, kind: "private", people: [kim], bots: [ada] });
  const { id: pats } = await seedChat(kit.knex, { homeId, people: [pat], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: kims, kind: "vault_item", botId: ada, body: ASKING });
  await assert.rejects(kit.turns.chat.settleVaultCard(pats, card, { data: DATA }, owner), CLOSED);
  assert.deepEqual([await bodyOf(card), await vaultItems()], [ASKING, 0]);
});

test("a card that isn't an asking Vault card is never added to the Vault, and stays as it was", async (context) => {
  const { kit, homeId, pat, ada, owner, bodyOf, vaultItems } = await homeWithCards(context);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat], bots: [ada] });
  const form = { site: "bank.example", form: "login", status: "pending", for: { id: pat, name: "Pat" } };
  const secureForm = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "secure_form", botId: ada, body: form });
  const shownBody = { itemId: "1", kind: "secret", label: "Office Wi-Fi", status: "shown" };
  const shown = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "vault_item", botId: ada, body: shownBody });
  await assert.rejects(kit.turns.chat.settleVaultCard(chat, secureForm, { data: DATA }, owner), CLOSED);
  await assert.rejects(kit.turns.chat.settleVaultCard(chat, shown, { data: DATA }, owner), CLOSED);
  assert.deepEqual([await bodyOf(secureForm), await bodyOf(shown), await vaultItems()], [form, shownBody, 0]);
});

test("another home's owner can't reach a home's Vault card: the chat isn't there for them", async (context) => {
  const { kit, homeId, pat, ada, bodyOf, vaultItems } = await homeWithCards(context);
  const { id: chat } = await seedChat(kit.knex, { homeId, kind: "public", people: [pat], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "vault_item", botId: ada, body: ASKING });
  const elsewhere = await homeOfPeople(kit, ["Sam"]);
  const sam = memberOptions({ userId: elsewhere.people[0], homeId: elsewhere.homeId, permissions: ["workspace.settings.update"] });
  await assert.rejects(kit.turns.chat.settleVaultCard(chat, card, { data: DATA }, sam), { statusCode: 404 });
  assert.deepEqual([await bodyOf(card), await vaultItems()], [ASKING, 0]);
  assert.equal(Number((await kit.knex("vault_items").where({ workspace_id: elsewhere.homeId }).count("* as n").first()).n), 0);
});

test("the item a Vault card adds is of the card's kind, whatever kind the press names", async (context) => {
  const { kit, homeId, pat, ada, owner } = await homeWithCards(context);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat], bots: [ada] });
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "vault_item", botId: ada, body: ASKING });
  const login = { website: "bank.example", username: "pat", password: "Bank-Pass-1" };
  // A login's fields as the press's data, and a kind of its own beside it: the card asked for a secret, and a secret
  // needs a name and a value, which they aren't.
  await assert.rejects(kit.turns.chat.settleVaultCard(chat, card, { kind: "login", data: { ...login, kind: "login" } }, owner), {
    statusCode: 400,
    code: "account_vault_secret_incomplete",
    message: "A secret needs a name and a value."
  });
  const added = await kit.turns.chat.settleVaultCard(chat, card, { kind: "login", data: { ...DATA, kind: "login" } }, owner);
  assert.deepEqual((await kit.knex("vault_items").where({ workspace_id: homeId }).select("kind", "label")), [{ kind: "secret", label: "Office Wi-Fi" }]);
  assert.equal(added.item.kind, "secret");
});

test("a secure form is filled only by the person it's for: anyone else's press types nothing and keeps nothing", async (context) => {
  const filled = [];
  const computer = { fill: async (_chat, values) => { filled.push(values); return { filled: ["username", "password"], url: "", screenshot: "s" }; } };
  const { kit, homeId, pat, kim, ada, bodyOf, vaultItems } = await homeWithCards(context, { computer });
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat, kim], bots: [ada] });
  const form = { site: "bank.example", form: "login", status: "pending", for: { id: pat, name: "Pat" } };
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, kind: "secure_form", botId: ada, body: form });
  // Kim manages the home too, so the refusal is the card's, never the Vault's.
  const kimManaging = memberOptions({ userId: kim, homeId, permissions: ["workspace.settings.update"] });
  await assert.rejects(kit.turns.chat.settleSecureForm(chat, card, { action: "submit", username: "kim", password: "Kim-Pass-1", save: true }, kimManaging), {
    statusCode: 403,
    code: "bots_waiting_for_other",
    message: "This is waiting for Pat's OK."
  });
  await assert.rejects(kit.turns.chat.settleSecureForm(chat, card, { action: "close" }, kimManaging), { statusCode: 403, code: "bots_waiting_for_other" });
  assert.deepEqual([filled, await bodyOf(card), await vaultItems()], [[], form, 0]);
});
