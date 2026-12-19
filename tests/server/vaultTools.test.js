import assert from "node:assert/strict";
import test from "node:test";
import { toModelHistory } from "../../packages/bots/src/server/botAgent.js";
import { previewOf } from "../../packages/bots/src/server/botRows.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { buildVaultTools } from "../../packages/bots/src/server/vaultTools.js";
import { turnDoubles, vaultHolding } from "../support/botDoubles.mjs";

// The home's Vault as a bot has it (D-263): vault_list names what's saved, never a hidden value, searched by the server;
// vault_card posts one card per item, or asks for one the Vault hasn't got.
const COUNTS = Object.freeze({ all: 4, login: 1, card: 1, secret: 1, contact: 1 });
const ITEMS = [
  { id: "1", kind: "login", label: "bank.example", data: { website: "bank.example", username: "pat" } },
  { id: "2", kind: "card", label: "Visa •••• 4242", data: { brand: "Visa", last4: "4242", expiry: "07/28", name: "Pat" } },
  { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } },
  { id: "4", kind: "contact", label: "Front desk", data: { fullName: "Front desk", phone: "555" } }
];

function tools() {
  const asked = [];
  const after = [];
  const account = {
    // As the account answers a page: the next one's mark, and the counts on the first page only.
    vault: async (params) => {
      asked.push(params);
      return { items: ITEMS, next: params.after ? null : "1", ...(params.after ? {} : { counts: COUNTS }) };
    },
    vaultItem: async (id) => ITEMS.find((item) => item.id === id) ?? null
  };
  return { asked, after, built: buildVaultTools({ account, call: {}, after }) };
}

const LISTED = [
  { id: "1", kind: "login", label: "bank.example", website: "bank.example", username: "pat" },
  { id: "2", kind: "card", label: "Visa •••• 4242", brand: "Visa", last4: "4242", expiry: "07/28" },
  { id: "3", kind: "secret", label: "Office Wi-Fi", name: "Office Wi-Fi" },
  { id: "4", kind: "contact", label: "Front desk" }
];

test("vault_list names each item by what identifies it, and passes its kind, words and page to the server", async () => {
  const { asked, built } = tools();
  const listed = await built.vaultList.execute({ kind: "login", q: "bank", after: "9" });
  assert.deepEqual(asked, [{ kind: "login", q: "bank", after: "9" }]);
  assert.deepEqual(listed, { items: LISTED, next: null });
});

test("vault_list's first page says where the next starts and how many items of each kind the Vault holds", async () => {
  const { built } = tools();
  assert.deepEqual(await built.vaultList.execute({}), { items: LISTED, next: "1", counts: COUNTS });
});

const SHOWN = Object.freeze({
  status: "card shown",
  note: "The person sees the item's card below; you never see its value. Say in one line what it's for."
});

test("vault_card shows an item once a reply, and says when there's no such item", async () => {
  const { after, built } = tools();
  assert.deepEqual(await built.vaultCard.execute({ item: "3" }), SHOWN);
  assert.deepEqual(await built.vaultCard.execute({ item: "3" }), SHOWN);
  assert.deepEqual(after, [{ kind: "vault_item", role: "bot", body: { itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" } }]);
  assert.deepEqual(await built.vaultCard.execute({ item: "99" }), {
    status: "not found",
    note: "There's no such item in the vault. Use vault_list to find it."
  });
  assert.equal(after.length, 1);
});

test("vault_card with add asks the person to save a login or secret", async () => {
  const { after, built } = tools();
  assert.deepEqual(await built.vaultCard.execute({ add: { kind: "login", label: "Shop", site: " shop.example " } }), {
    status: "card shown",
    note: "A card below lets the home's owners and admins add it; you never see what they type. Say in one line what to save, then carry on without it."
  });
  assert.deepEqual(after, [{ kind: "vault_item", role: "bot", body: { kind: "login", label: "Shop", site: "shop.example", status: "asking" } }]);
});

test("vault_card with neither an item nor an add says what to give, and posts no card", async () => {
  const { after, built } = tools();
  assert.deepEqual(await built.vaultCard.execute({}), { error: "Give an item from vault_list, or add with the item the person should save." });
  assert.deepEqual(after, []);
});

test("a Vault that refuses a bot's read answers the bot its refusal, and no card is posted", async () => {
  const after = [];
  const refusing = async () => {
    throw Object.assign(new Error("The Vault isn't set up to keep passwords, cards and secrets on this server."), { code: "account_vault_unavailable" });
  };
  const built = buildVaultTools({ account: { vault: refusing, vaultItem: refusing }, call: {}, after });
  const refusal = { error: "The Vault isn't set up to keep passwords, cards and secrets on this server." };
  assert.deepEqual([await built.vaultList.execute({}), await built.vaultCard.execute({ item: "3" })], [refusal, refusal]);
  assert.deepEqual(after, []);
});

test("a Vault whose database doesn't answer tells the bot it couldn't be read now, never the database's words, and logs it", async (context) => {
  const after = [];
  const down = new Error("connect ECONNREFUSED 10.0.0.5:5432");
  const failing = async () => {
    throw down;
  };
  const logged = context.mock.method(console, "error", () => {});
  const built = buildVaultTools({ account: { vault: failing, vaultItem: failing }, call: {}, after });
  const sorry = { error: "The home's Vault couldn't be read just now. Say so, and try again in a moment." };
  assert.deepEqual([await built.vaultList.execute({}), await built.vaultCard.execute({ item: "3" })], [sorry, sorry]);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [
    ["A bot's read of the home's Vault failed:", down],
    ["A bot's read of the home's Vault failed:", down]
  ]);
  assert.deepEqual(after, []);
});

// A reply that says "the card below" about a Vault card has its card: the reply's checks (replyChecks.js, botReplies.js)
// don't send it back for a card it didn't show.
test("a Vault card a reply shows is the card below it", async () => {
  const seat = { id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "public" } };
  const account = { openLogins: async () => [], vaultBlanker: vaultHolding([]), vaultItem: async (id) => ITEMS.find((item) => item.id === id) ?? null };
  const run = buildTools(turnDoubles({ computer: null, account, seat }));
  assert.equal(run.showsCard(), false);
  await run.tools.vaultCard.execute({ item: "3" });
  assert.equal(run.showsCard(), true);
});

// Showing an item is for the person who asks to see it (D-263): in work another bot asked for (viaBot, D-46) the person's
// own words aren't in the turn, so vault_card shows nothing there; asking for an item the vault lacks still works. A bot
// on a request once showed a login nobody asked for while trying its tools out.
test("in work another bot asked for, vault_card shows no item, says why, and still asks for one the vault lacks", async () => {
  const seat = { id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "15", chat: { id: "14", kind: "private" } };
  const account = { openLogins: async () => [], vaultBlanker: vaultHolding([]), vaultItem: async (id) => ITEMS.find((item) => item.id === id) ?? null };
  const run = buildTools(turnDoubles({ computer: null, account, seat, viaBot: true }));
  assert.deepEqual(await run.tools.vaultCard.execute({ item: "3" }), {
    error: "vault_card shows an item only in the person's own turn, when they ask to see it, and this is work another bot asked for. " +
      "Don't show it: if they need it, say they can ask you for it or open it in Settings → Vault."
  });
  assert.equal(run.showsCard(), false);
  assert.equal((await run.tools.vaultCard.execute({ add: { kind: "login", label: "Shop" } })).status, "card shown");
});

test("a Vault card reads to the bot that posted it as the item it shows, or whether the one it asked for was added", async () => {
  const card = (id, body) => ({ id, kind: "vault_item", role: "bot", authorBotId: "7", body });
  const read = toModelHistory([
    card("1", { itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" }),
    card("2", { kind: "login", label: "Shop", status: "asking" }),
    card("3", { itemId: "9", kind: "login", label: "shop.example", status: "added" })
  ], { botId: "7" });
  assert.deepEqual(read, [
    { role: "assistant", content: "(Vault card shown for \"Office Wi-Fi\"; its id is 3)" },
    { role: "assistant", content: "(Vault card asking for \"Shop\": not added yet)" },
    { role: "assistant", content: "(Vault card asking for \"shop.example\": added to the vault; its id is 9)" }
  ]);
  assert.equal(previewOf({ kind: "vault_item", body: { label: "Office Wi-Fi" } }), "Vault: Office Wi-Fi");
});

// A draft whose Send may or may not have gone (botCards.js sendFailed) reads so to its bot, which then says neither.
test("a draft card whose last Send may have gone reads to its bot as unknown, to be looked at in Sent", async () => {
  const draft = (id, body) => ({ id, kind: "draft", role: "bot", authorBotId: "7", body: { to: "ana@example.com", status: "pending", ...body } });
  assert.deepEqual(toModelHistory([draft("1", {}), draft("2", { unsure: true })], { botId: "7" }), [
    { role: "assistant", content: "(Draft to ana@example.com shown, waiting for Send)" },
    {
      role: "assistant",
      content: "(Draft to ana@example.com shown, waiting for Send; the person's last Send may or may not have gone (its app didn't say), " +
        "so don't say either way: tell them to look in its Sent before pressing Send again)"
    }
  ]);
});
