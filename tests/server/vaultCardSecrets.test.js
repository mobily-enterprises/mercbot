import assert from "node:assert/strict";
import test from "node:test";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles, vaultHolding } from "../support/botDoubles.mjs";

// D-263: a Vault value a bot read never shows in what it writes. A Vault card asking for an item shows the name and site
// the bot gave it to everyone in the chat, in the chat list's preview and in later turns' history, so they're blanked as
// its reply and status lines are (botTurns.js withoutSecrets); a card whose Vault values can't be read isn't posted.

const SEAT = Object.freeze({
  id: "7", name: "Juno", workspace_id: "1", user_id: "10", chat_id: "3", chat_bot_id: "30", waiting_task: null,
  chat: { id: "3", kind: "public", title: "Trip", lead_chat_bot_id: "30", direct_bot_id: null, app_id: null, bot_app_id: null }
});
const PRESENT = Object.freeze({ people: [{ user_id: "10", name: "Ada" }], bots: [{ bot_id: "7", chat_bot_id: "30", name: "Juno" }] });

/** A person's turn's tools over `account` as the home's Vault. */
async function vaultTools(account) {
  const doubles = turnDoubles({});
  const turns = createBotTurns({
    ...doubles,
    account,
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
  const { run } = await turns.turnTools(SEAT, { timeZone: "UTC", turn: {}, present: PRESENT, post: async () => {} }, { context: {} });
  return run;
}

const cards = (run) => run.after.filter((message) => message.kind === "vault_item").map((message) => message.body);

test("a Vault card asking for an item has the Vault's values blanked out of its name and site", async () => {
  const run = await vaultTools({ vaultBlanker: vaultHolding(["Zebra-Quartz-77"]) });
  await run.tools.vaultCard.execute({ add: { kind: "login", label: "Bank Zebra-Quartz-77", site: "bank.example/Zebra-Quartz-77" } });
  assert.deepEqual(cards(run), [{ kind: "login", label: "Bank •••", site: "bank.example/•••", status: "asking" }]);
});

test("a Vault card whose Vault values can't be read isn't posted, and the bot is told why", async (context) => {
  context.mock.method(console, "warn", () => {});
  const keeperDown = Object.assign(new Error("The Vault's key keeper isn't answering."), { code: "account_vault_keeper_missing" });
  const run = await vaultTools({ vaultBlanker: async () => { throw keeperDown; } });
  const answer = await run.tools.vaultCard.execute({ add: { kind: "secret", label: "Office Wi-Fi" } });
  assert.deepEqual([answer, cards(run)], [
    { error: "The home's Vault didn't answer, so the card wasn't shown. Say so, and try again in a moment." },
    []
  ]);
});
