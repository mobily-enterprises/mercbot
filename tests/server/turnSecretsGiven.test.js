import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// A bot can only repeat a Vault value its chat was given (D-263, amended 2026-12-16): a turn's posts are blanked of the
// values of the items its own chat was given (account.openSecrets for that chat, botTurns.js turnSecrets), and a login
// sign_in_with_saved_login fills in is given to the chat (account.giveLogin) and blanked from the rest of the turn at
// once, without opening the Vault again.

const VALUE = "Zebra-Quartz-77";

/** The turns over a Vault whose values for a chat `openSecrets` answers; each chat it's asked for is kept in `asked`. */
function turnsWith(openSecrets) {
  const asked = [];
  const account = { openSecrets: async (chatId, options) => (asked.push(chatId), openSecrets(chatId, options)) };
  const turns = createBotTurns({ ...turnDoubles({}), account, knowledge: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, commonKnowledge: {}, requests: {}, cards: {} });
  return { turns, asked };
}

test("a turn's posts are blanked of the values its own chat was given, asked of the Vault for that chat", async () => {
  const { turns, asked } = turnsWith(async (chatId) => (chatId === "3" ? [VALUE] : []));
  assert.equal(await turns.turnSecrets({ context: {} }, "3").text(`Signed in with ${VALUE}.`), "Signed in with •••.");
  assert.deepEqual(asked, ["3"]);
});

test("a value given during a turn is blanked from what it posts after, without opening the Vault again", async () => {
  const { turns, asked } = turnsWith(async () => []);
  const secrets = turns.turnSecrets({ context: {} }, "3");
  assert.equal(await secrets.text("Opening the bank's page."), "Opening the bank's page.");
  secrets.add(VALUE);
  assert.equal(await secrets.text(`Signed in with ${VALUE}.`), "Signed in with •••.");
  assert.deepEqual(await secrets.messages([{ kind: "text", role: "bot", body: { text: `It's ${VALUE}.` } }]), [
    { kind: "text", role: "bot", body: { text: "It's •••." } }
  ]);
  assert.deepEqual(asked, ["3"]);
});

const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } });

test("a saved login filled in is given to the chat and to the turn's blanking", async () => {
  const login = { id: "3", label: "example.com", website: "example.com", username: "pat", password: "s3cret!" };
  const given = [];
  const blanked = [];
  const account = {
    openLogins: async () => [login],
    giveLogin: async (chatId, itemId) => (given.push([chatId, itemId]), login),
    openSecrets: async () => []
  };
  const computer = { fill: async () => ({ filled: ["username", "password"], url: "https://example.com/login" }), status: async () => null };
  const run = buildTools(turnDoubles({ computer, account, seat: SEAT, secretGiven: (value) => blanked.push(value) }));
  assert.equal((await run.tools.signInWithSavedLogin.execute({ site: "example.com" })).status, "filled");
  assert.deepEqual([given, blanked], [[["14", "3"]], ["s3cret!"]]);
});
