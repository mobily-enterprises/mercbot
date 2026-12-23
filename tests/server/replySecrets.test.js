import assert from "node:assert/strict";
import test from "node:test";
import { BLANKED_FROM } from "../../packages/account/src/server/vaultFingerprints.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles, vaultHolding } from "../support/botDoubles.mjs";

// D-263: a login's or secret's value a bot reads is blanked out of its reply (botTurns.js withoutSecrets, which
// botReplies.js applies to every reply's text before it's posted). The account finds the values by fingerprint (vaultBlanker, D-263);
// a server that keeps no Vault has none to blank. When they can't be opened (the key keeper down), the reply is held
// back with a sorry and one log line, never posted with a value in it unblanked.

/** The turns with `account` as the home's Vault. */
function turnsWith(account) {
  const doubles = turnDoubles({});
  return createBotTurns({ ...doubles, account, knowledge: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, commonKnowledge: {}, requests: {}, cards: {} });
}

const refusing = (code, message) => async () => {
  throw Object.assign(new Error(message), { code });
};

test("a Vault value in a bot's reply is blanked out", async () => {
  const turns = turnsWith({ vaultBlanker: vaultHolding(["Zebra-Quartz-77"]) });
  assert.equal(await turns.withoutSecrets("Signed in with Zebra-Quartz-77.", {}), "Signed in with •••.");
});

test(`a Vault value shorter than ${BLANKED_FROM} characters, too short to tell from ordinary words, is left in the reply`, async () => {
  const turns = turnsWith({ vaultBlanker: vaultHolding(["abc"]) });
  assert.equal(await turns.withoutSecrets("Signed in as abc.", {}), "Signed in as abc.");
});

test("a reply whose Vault values can't be read is held back with a sorry, and the failure is logged", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const turns = turnsWith({ vaultBlanker: refusing("account_vault_keeper_missing", "The Vault's key keeper isn't answering.") });
  assert.equal(
    await turns.withoutSecrets("Signed in with Zebra-Quartz-77.", {}),
    "I can't show my reply just now: the home's Vault didn't answer, so I couldn't make sure no saved password is in it. Ask me again in a moment."
  );
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["A bot's reply was held back: the Vault's values couldn't be read to keep them out of it: The Vault's key keeper isn't answering."]
  ]);
});

test("a server that keeps no Vault holds no reply back: there's nothing to blank", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const turns = turnsWith({ vaultBlanker: refusing("account_vault_unavailable", "The Vault isn't set up on this server.") });
  assert.equal(await turns.withoutSecrets("All done.", {}), "All done.");
  assert.deepEqual(warned.mock.calls, []);
});

// The status lines a bot writes as it works (a tool's acknowledgement, a routine's) are its reply as people see it, so
// they're blanked the same way; one whose Vault values can't be read isn't posted at all.
const SEAT = Object.freeze({
  id: "7", name: "Juno", workspace_id: "1", user_id: "10", chat_id: "3", chat_bot_id: "30", waiting_task: null,
  chat: { id: "3", kind: "public", title: "Trip", lead_chat_bot_id: "30", direct_bot_id: null, app_id: null, bot_app_id: null }
});
const PRESENT = Object.freeze({ people: [{ user_id: "10", name: "Ada" }], bots: [{ bot_id: "7", chat_bot_id: "30", name: "Juno" }] });

/** A person's turn's tools over `account`, every change asking first; what they post at once is kept in `posted`. */
async function statusTools(account) {
  const doubles = turnDoubles({});
  const turns = createBotTurns({
    ...doubles,
    account,
    approvals: { decide: async () => "ask" },
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
  const posted = [];
  const { run } = await turns.turnTools(SEAT, { timeZone: "UTC", turn: {}, present: PRESENT, post: async (messages) => posted.push(...messages) }, { context: {} });
  return { run, posted };
}

/** What a tool call came to: its answer, or the message it was refused with. */
const outcomeOf = (call) => call.then((answer) => ({ answer }), (error) => ({ refused: error.message }));

// No drive is connected here: the tool answers so, after its status line.
const NO_DRIVE = Object.freeze({
  answer: { error: "Google Drive or OneDrive isn't connected. Offer to connect it in Connect accounts, or use the website in your browser instead." }
});

const ROUTINE = { name: "Router check", schedule: "Every day at 8", instructions: "Check the router.", cron: "0 8 * * *", timezone: "UTC" };

test("a status line or routine acknowledgement a bot writes has the Vault's values blanked out", async () => {
  const { run, posted } = await statusTools({ vaultBlanker: vaultHolding(["Zebra-Quartz-77"]) });
  assert.deepEqual(await outcomeOf(run.tools.listDriveFiles.execute({ acknowledgement: "Checking the drive for Zebra-Quartz-77." })), NO_DRIVE);
  assert.deepEqual(posted.map((message) => message.body.text), ["Checking the drive for •••."]);
  await run.tools.createRoutine.execute({ ...ROUTINE, acknowledgement: "Setting up the check with Zebra-Quartz-77." });
  assert.deepEqual(run.before.filter((message) => message.body.lead).map((message) => message.body.text), ["Setting up the check with •••."]);
});

test("a status line whose Vault values can't be read isn't posted", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { run, posted } = await statusTools({ vaultBlanker: refusing("account_vault_keeper_missing", "The Vault's key keeper isn't answering.") });
  assert.deepEqual(await outcomeOf(run.tools.listDriveFiles.execute({ acknowledgement: "Checking the drive for Zebra-Quartz-77." })), NO_DRIVE);
  await run.tools.createRoutine.execute({ ...ROUTINE, acknowledgement: "Setting up the check with Zebra-Quartz-77." });
  assert.deepEqual([posted, run.before.filter((message) => message.body.lead)], [[], []]);
});
