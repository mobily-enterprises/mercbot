import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import gmail from "../../plugins/gmail/plugin.json" with { type: "json" };
import { accessOf } from "../support/appKey.mjs";
import { botsOf, homeOfPeople, startChatTurns, startChatTurnsOnce } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { setTestSettings } from "../support/testEnv.mjs";

// D-263, second amendment of 2026-12-16: a bot's posts are blanked of every value of its home's Vault, wherever the bot
// read it: a person pasting it into a message, a web page, an email. Real turns over the home's real Vault (its values
// fingerprinted, nothing opened to blank), a scripted reply repeating what the bot read, against the disposable test
// database.
setTestSettings({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });

const VALUE = "Purple-Llama-9";

/** The Gmail account the turn's person connected, and the app's entry, as the integrations service answers them. */
const MAILBOX = { id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", mine: true };
const integrations = (person) => ({
  app: (id) => (id === "gmail" ? gmail : null),
  appName: (id) => (id === "gmail" ? gmail.name : id),
  reachableAccounts: async (_call, { pluginIds = [] } = {}) => (pluginIds.includes("gmail") ? [{ ...MAILBOX, userId: person() }] : []),
  toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
  connections: { accessToken: async (id) => accessOf(`key-${id}`) }
});

// The file's connection and the bots' parts, the home's real Vault among them (account), started once.
let shared;
before(async () => {
  shared = await startChatTurnsOnce();
});
after(() => shared.stop());

/**
 * Pat's bot in Pat's direct chat, the home's Vault holding a secret whose value is VALUE; `reply` is the bot's scripted
 * reply, Pat's message `said`. Answers the text the bot posted.
 */
async function replyTo(context, said, reply, options = {}) {
  let pat;
  const kit = await startChatTurns(context, { shared, checkClaims: null, reply, ...options, integrations: integrations(() => String(pat)) });
  const { homeId, people } = await homeOfPeople(kit, ["Pat"]);
  [pat] = people;
  const owner = memberOptions({ userId: pat, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  await shared.parts.account.addVaultItem({ kind: "secret", data: { name: "Office Wi-Fi", value: VALUE } }, owner);
  const [bot] = await botsOf(kit, homeId, pat, ["Bot"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const as = kit.as(pat, homeId);
  const sent = await kit.turns.chat.sendMessage(chat, { text: said }, as);
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
  await kit.drain(10000);
  const posted = await kit.knex("messages").where({ conversation_id: chat, role: "bot", kind: "text" }).orderBy("id").select("body");
  return posted.map(({ body }) => body.text);
}

test("a Vault value pasted into a person's message and repeated by the bot is blanked from its reply", async (context) => {
  const posted = await replyTo(context, `The Wi-Fi password is ${VALUE}, write it down for me`, async (_bot, history) => {
    const last = [...history].reverse().find((message) => message.role === "user");
    return { text: `Noted: ${last.body.text.split(" ")[4].replace(",", "")}.`, transcript: [] };
  });
  assert.deepEqual(posted, ["Noted: •••."]);
});

test("a Vault value inside a web page the bot read and repeated is blanked from its reply", async (context) => {
  const computer = { browse: async (_computerId, url) => ({ url, title: "Router", text: `Guest network key: ${VALUE}`, screenshot: "router.png" }) };
  const posted = await replyTo(context, "What's on the router's page?", async (_bot, _history, tools) => {
    const page = await tools.openWebPage.execute({ url: "https://router.example/" });
    return { text: `The page says: ${JSON.stringify(page).match(/Guest network key: [^"\\<]+/u)[0]}`, transcript: [] };
  }, { computer });
  assert.deepEqual(posted, ["The page says: Guest network key: •••"]);
});

test("a Vault value inside an email the bot read and repeated is blanked from its reply", async (context) => {
  const headers = [{ name: "From", value: "it@example.com" }, { name: "Subject", value: "Wi-Fi" }];
  routeFetch(context, {
    "/messages/m7": [200, { id: "m7", threadId: "t7", payload: { headers, mimeType: "text/plain", body: { data: Buffer.from(`The new key is ${VALUE}`).toString("base64url") } } }]
  });
  const posted = await replyTo(context, "What did IT send me?", async (_bot, _history, tools) => {
    const email = await tools.readEmail.execute({ id: "m7" });
    return { text: `IT wrote: ${JSON.stringify(email).match(/The new key is [^"\\<]+/u)[0]}`, transcript: [] };
  });
  assert.deepEqual(posted, ["IT wrote: The new key is •••"]);
});
