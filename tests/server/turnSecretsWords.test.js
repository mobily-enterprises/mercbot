import assert from "node:assert/strict";
import test from "node:test";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles, vaultHolding } from "../support/botDoubles.mjs";

// D-263: every card and line a bot's turn posts has the Vault's values blanked out of its words (botTurns.js
// turnSecrets().messages), and a message with words isn't posted when they can't be read. What a card runs once the
// person says yes (an approval's action) and the model's own steps (a reply's transcript) aren't words shown, so they
// stay as they are. A voice memo's transcript is words (MercbotVoiceMemo.vue shows it), and what it speaks is cleared
// before it's spoken (fileTools.js send_voice_memo).

const SECRET = "Zebra-Quartz-77";
const KEEPER_DOWN = "The Vault's key keeper isn't answering.";

const opening = async () => [SECRET];
const failing = async () => {
  throw Object.assign(new Error(KEEPER_DOWN), { code: "account_vault_keeper_missing" });
};

/** The turns over `files`, with a Vault holding the values `values` answers. */
function turnsWith(values, files = undefined) {
  const doubles = turnDoubles({ files });
  return createBotTurns({
    ...doubles,
    account: { vaultBlanker: vaultHolding(values) },
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
}

const memo = (words) => ({ kind: "voice", role: "bot", body: { path: "/files/chat/Voice/memo-1.wav", seconds: 3, words } });

test("a voice memo's transcript has the Vault's values blanked out", async () => {
  const turns = turnsWith(opening);
  assert.deepEqual(await turns.turnSecrets({}).messages([memo(`The Wi-Fi key is ${SECRET}.`)]), [memo("The Wi-Fi key is •••.")]);
});

test("a voice memo whose Vault values can't be read isn't posted", async (context) => {
  context.mock.method(console, "warn", () => {});
  const turns = turnsWith(failing);
  assert.deepEqual(await turns.turnSecrets({}).messages([memo(`The Wi-Fi key is ${SECRET}.`)]), []);
});

test("an approval's action keeps the bot's words as they are while its question is blanked", async () => {
  const turns = turnsWith(opening);
  const action = { id: "save_note", args: { text: `Wi-Fi key ${SECRET}` } };
  const card = (question) => ({
    kind: "choice",
    role: "bot",
    body: { purpose: "approval", question, options: ["Go ahead", "Don't do it"], multi: false, chosen: null, action }
  });
  assert.deepEqual(await turns.turnSecrets({}).messages([card(`Save ${SECRET} as a note?`)]), [card("Save ••• as a note?")]);
});

test("a reply's transcript keeps the model's steps as they are while its text is blanked", async () => {
  const turns = turnsWith(opening);
  const transcript = [{ role: "assistant", content: [{ type: "text", text: `Typing ${SECRET} into the form.` }] }];
  const reply = (text) => ({ kind: "text", role: "bot", body: { text, transcript } });
  assert.deepEqual(await turns.turnSecrets({}).messages([reply(`Signed in with ${SECRET}.`)]), [reply("Signed in with •••.")]);
});

// A command's line opens to show what it was for, its script and its output (MercbotTimeline.vue): words shown like
// the line's own, so a Vault value the command read or printed is blanked there too (D-263).
test("a command line's reason, script and output have the Vault's values blanked out, its run and exit code kept", async () => {
  const turns = turnsWith(opening);
  const line = (why, script, output) => ({
    kind: "event",
    role: "system",
    body: { text: "Ran a command", icon: "command", commands: [{ why, script, output, exitCode: 0, run: "r1", running: false }] }
  });
  assert.deepEqual(
    await turns.turnSecrets({}).messages([line(`Signing in with ${SECRET}`, `login --password ${SECRET}`, `Logged in as ${SECRET}`)]),
    [line("Signing in with •••", "login --password •••", "Logged in as •••")]
  );
});

test("a message with no words still posts when the Vault can't be read", async (context) => {
  context.mock.method(console, "warn", () => {});
  const turns = turnsWith(failing);
  // A reply left part-way: no words yet, only the model's steps (botReplies.js), which aren't words shown.
  const steps = { kind: "text", role: "bot", body: { text: "", transcript: [{ role: "assistant", content: [{ type: "text", text: SECRET }] }] } };
  const said = { kind: "text", role: "bot", body: { text: "All done." } };
  assert.deepEqual(await turns.turnSecrets({}).messages([steps, said]), [steps]);
});

// What send_voice_memo speaks goes through the turn's withoutSecrets (botTurns.js turnTools) before it's spoken.
const SEAT = Object.freeze({
  id: "7", name: "Juno", workspace_id: "1", user_id: "10", chat_id: "3", chat_bot_id: "30", waiting_task: null,
  chat: { id: "3", kind: "public", title: "Trip", lead_chat_bot_id: "31", direct_bot_id: null, app_id: null, bot_app_id: null }
});
const PRESENT = Object.freeze({ people: [{ user_id: "10", name: "Ada" }], bots: [{ bot_id: "7", chat_bot_id: "30", name: "Juno" }] });

/** A person's turn's tools over a Vault holding the values `values` answers, with an office that records the text it speaks. */
async function speakingTools(values) {
  const spoken = [];
  const files = {
    apps: {
      voiceMemo: async (_place, text, path) => {
        spoken.push(text);
        return { path, seconds: 3 };
      }
    }
  };
  const turns = turnsWith(values, files);
  const { run } = await turns.turnTools(SEAT, { timeZone: "UTC", turn: {}, present: PRESENT, post: async () => {} }, { context: {} });
  return { run, spoken };
}

const memos = (run) => run.after.filter((message) => message.kind === "voice").map((message) => message.body.words);

test("a voice memo is spoken, and its transcript kept, with the Vault's values blanked out", async () => {
  const { run, spoken } = await speakingTools(opening);
  const answer = await run.tools.sendVoiceMemo.execute({ text: ` The Wi-Fi key is ${SECRET}. ` });
  await run.finish();
  assert.deepEqual([answer, spoken, memos(run)], [
    { status: "sent", seconds: 3, note: "The voice memo is below; add at most a short line, then carry on in text." },
    ["The Wi-Fi key is •••."],
    ["The Wi-Fi key is •••."]
  ]);
});

test("share_common_knowledge whose Vault values can't be read makes no card, and the bot is told the Vault didn't answer", async (context) => {
  context.mock.method(console, "warn", () => {});
  const turns = createBotTurns({
    ...turnDoubles({}),
    account: { vaultBlanker: failing },
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS, homeName: async () => "Inkwell" },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
  const { run } = await turns.turnTools(SEAT, { timeZone: "UTC", turn: {}, present: PRESENT, post: async () => {}, tells: true }, { context: {} });
  const answer = await run.tools.shareCommonKnowledge.execute({ text: "We're away the first week of August" });
  assert.deepEqual([answer, run.after], [
    { error: "The home's Vault didn't answer, so nothing was shared. Say so, and try again in a moment." },
    []
  ]);
});

test("a voice memo whose Vault values can't be read isn't spoken, and the bot is told why", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { run, spoken } = await speakingTools(failing);
  const answer = await run.tools.sendVoiceMemo.execute({ text: `The Wi-Fi key is ${SECRET}.` });
  await run.finish();
  assert.deepEqual([answer, spoken, memos(run)], [
    { error: "The home's Vault didn't answer, so the voice memo wasn't made. Say so, and try again in a moment." },
    [],
    []
  ]);
});
