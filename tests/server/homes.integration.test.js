import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createBotsService } from "../../packages/bots/src/server/botsService.js";
import { buildMailTools } from "../../packages/bots/src/server/mailTools.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { newHome, newPeople, newStamp, separateHome, testBot, testHome } from "../support/homes.mjs";
import { serviceDoubles } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts, startBotRecords } from "../support/botRecords.mjs";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { seedChat } from "../support/chatFixtures.mjs";


/** A member's call options in the home, as their request's would be; owners and admins manage it. */
function inHome(userId, homeId, { manages = false } = {}) {
  return requestContextOptions({
    user: { id: userId },
    workspace: { id: homeId },
    membership: { roleSid: manages ? "owner" : "member" },
    permissions: manages ? ["workspace.settings.update"] : []
  });
}

// Homes (D-36, D-112): everyone in a home sees its bots, each person has their own direct chat with one, and a chat of
// several people is theirs together, with one computer for each bot in it.
async function setup(context) {
  const knex = await connectTestDatabase();
  const pat = (await knex("users").orderBy("id").first()).id;
  const stamp = newStamp();
  // Made without their own cleanup: the test's rows go in the order below.
  const [kim, outside] = await newPeople({ knex }, ["Kim", "Sam"], { stamp });
  const homeId = await testHome(knex, pat);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: kim, role_sid: "member", status: "active" });
  // Sam's own home: the routes let a person call only in a home they belong to (JSKIT checks it).
  const { homeId: elsewhere } = await newHome({ knex }, outside, { name: "Sam's home", slug: "sam", personal: true, stamp });
  const bot = await testBot(knex, pat, { name: `Shared ${stamp}` });
  // The chats a test makes, deleted with the rest.
  const made = [];
  // A home of the test's own for its accounts, which no other test file connects any in.
  const accountsHome = await separateHome(knex, pat, [kim]);
  context.after(async () => {
    await knex("workspaces").where({ id: accountsHome }).del();
    await knex("conversations").where({ workspace_id: homeId }).whereIn("id", made).del();
    await knex("conversations").where({ direct_bot_id: bot.id }).del();
    await knex("bots").where({ id: bot.id }).del();
    await knex("workspace_memberships").where({ workspace_id: elsewhere }).del();
    await knex("workspaces").where({ id: elsewhere }).del();
    await knex("users").whereIn("id", [kim, outside]).del();
    await knex.destroy();
  });
  const records = await startBotRecords(knex, context);
  const bots = createBotsService(serviceDoubles({ knex, records, approvals: { decide: async () => "allow" }, reply: async () => ({ text: "Noted.", transcript: [] }) }));
  /** A member's request in the home (or in another home of theirs), as the bots routes make its options. */
  const as = (userId, home = homeId) => memberOptions({ userId, homeId: home });
  /** A chat in the home, with `people` and the bot (seedChat's fields), deleted afterwards: its id. */
  const chatOf = async (fields) => {
    const { id } = await seedChat(knex, { homeId, ...fields });
    made.push(id);
    return String(id);
  };
  return { knex, records, bots, as, homeId, accountsHome, elsewhere, pat, kim, outside, bot, chatOf, made };
}

// A direct chat is the chat a bot's [Message] reopens, one per person and bot, and Private: only its person opens it
// and finds its words. One home for these, each subtest one behaviour, in order.
test("two people in a home", async (context) => {
  const { knex, bots, as, pat, kim, bot, chatOf } = await setup(context);
  const tag = `words-${Date.now()}`;
  // testBot's chat is Pat's direct chat with the bot.
  const patsChat = String(bot.conversation_id);
  await bots.chat.sendMessage(patsChat, { text: `Pat's ${tag}` }, as(pat));

  await context.test("share its bots", async () => {
    assert.ok((await bots.listBots(as(kim))).bots.some((entry) => entry.id === String(bot.id)), "Kim sees the home's bot");
  });

  await context.test("each have their own direct chat with a bot, made once, then opened", async () => {
    const { chat: kims } = await bots.chats.direct(bot.id, as(kim));
    assert.notEqual(kims.id, patsChat, "Kim's direct chat with it is her own");
    assert.equal(kims.onboardingStep, "intro-greet", "and the bot will introduce itself to Kim there");
    assert.equal((await bots.chats.direct(bot.id, as(kim))).chat.id, kims.id, "made once, then opened");
    assert.deepEqual((await bots.chat.messages(kims.id, {}, as(kim))).messages.filter((message) => message.kind === "text"), [], "nothing from Pat's");
    const directs = (await knex("conversations").where({ direct_bot_id: bot.id }).pluck("direct_user_id")).map(String).sort();
    assert.deepEqual(directs, [pat, kim].map(String).sort(), "one direct chat each");
  });

  await context.test("find another's direct chat Private: never opened, found, listed or a room to visit", async () => {
    await assert.rejects(bots.chats.get(patsChat, as(kim)), { statusCode: 404 }, "Kim can't open Pat's direct chat");
    await assert.rejects(bots.chat.messages(patsChat, {}, as(kim)), { statusCode: 404 });
    assert.equal((await bots.search(tag, as(kim))).messages.length, 0, "search never finds it for her");
    assert.equal((await bots.search(tag, as(pat))).messages.length, 1, "Pat finds his own words");
    assert.ok(!(await bots.chats.list({}, as(kim))).chats.some((entry) => entry.id === patsChat));
    assert.ok(!(await bots.chats.publicRooms({}, as(kim))).chats.some((entry) => entry.id === patsChat), "a direct chat is never a room to visit");
  });

  await context.test("each pin a chat of both in their own place", async () => {
    const both = await chatOf({ title: "Both", people: [pat, kim], bots: [bot.id] });
    await bots.chats.changePlace(both, { pinned: true }, as(kim));
    assert.notEqual((await bots.chats.get(both, as(kim))).chat.place.pinPosition, null);
    assert.equal((await bots.chats.get(both, as(pat))).chat.place.pinPosition, null, "pins are each person's own");
  });
});

test("someone outside the home can't reach its chats, and a private chat is its people's own", async (context) => {
  const { bots, as, elsewhere, pat, kim, outside, bot, made } = await setup(context);
  await assert.rejects(bots.chat.messages(bot.conversation_id, {}, as(outside, elsewhere)), (error) => error.statusCode === 404);
  const { chat: weekend } = await bots.chats.create({ kind: "private", title: "Plan the weekend", bots: [String(bot.id)] }, as(pat));
  made.push(weekend.id);
  assert.ok((await bots.chats.list({}, as(pat))).chats.some((entry) => entry.id === weekend.id));
  assert.ok(!(await bots.chats.list({}, as(kim))).chats.some((entry) => entry.id === weekend.id), "Kim isn't in Pat's private chat");
  assert.ok(!(await bots.chats.publicRooms({}, as(kim))).chats.some((entry) => entry.id === weekend.id), "nor is it among the rooms she isn't in");
  await assert.rejects(bots.chat.messages(weekend.id, {}, as(kim)), (error) => error.statusCode === 404);
});

// Every account is its home's (D-111): anyone in the home adds one, everyone's bots use every one in any chat, and
// it's changed or removed by the person who added it or the home's owners and admins. One home for these, each subtest
// one behaviour, in order.
test("a home's accounts", async (context) => {
  const { knex, accountsHome: homeId, pat, kim, outside } = await setup(context);
  const catalogue = [{ id: "gmail", name: "Gmail" }];
  const { integrations } = await startIntegrations(knex, context, { catalogue });
  const owner = inHome(pat, homeId, { manages: true });
  const member = inHome(kim, homeId);

  const { accountId } = await integrations.addAccount("gmail", "family", owner);
  const { accountId: kims } = await integrations.addAccount("gmail", "", member);
  const names = (listed) => listed.plugins[0].accounts.map((account) => [account.id, account.name]).sort();

  await context.test("are everyone's in it, and their bots use every one in any chat", async () => {
    for (const [who, options] of [["Kim", member], ["Pat", owner]]) {
      const listed = (await integrations.list(options)).plugins[0].accounts;
      assert.deepEqual(listed.map((account) => account.id).sort(), [accountId, kims].sort(), `${who} sees every account of the home`);
      assert.ok(listed.every((account) => !("home" in account)), "no account is anyone's own");
      // A bot's turn reaches the same, in a room as in the person's own chat: the call is the same either way.
      assert.deepEqual((await integrations.reachableAccounts(options)).map((account) => account.id).sort(), [accountId, kims].sort(), `${who}'s bots use every one`);
    }
  });

  await context.test("are never reached from another home", async () => {
    const elsewhere = (await integrations.reachableAccounts(inHome(outside, -1))).map((account) => account.id);
    assert.ok(!elsewhere.map(String).includes(accountId), "another home never reaches it");
  });

  await context.test("can't be renamed, removed or paced by a member who didn't add them", async () => {
    // Kim, a member, didn't add Pat's.
    const refused = /Only the person who added this account and the home's owners and admins can change it/u;
    await assert.rejects(integrations.renameAccount(accountId, "ours", member), refused);
    await assert.rejects(integrations.removeAccount(accountId, member), refused);
    await assert.rejects(integrations.choosePace(accountId, "gentle", member), refused);
    assert.deepEqual(names(await integrations.list(member)), [[accountId, "family"], [kims, ""]].sort(), "the refusals changed nothing");
  });

  await context.test("refuse a pace that isn't one of the three, in words, keeping none", async () => {
    await assert.rejects(integrations.choosePace(accountId, "speedy", owner), { statusCode: 400, code: "integrations_account_pace_unknown", message: "Choose Gentle, Normal or Fast." });
    assert.equal((await knex("plugin_accounts").where({ id: accountId }).first()).pace, null);
  });

  await context.test("are renamed by an owner, or by the member who added them", async () => {
    assert.deepEqual(names(await integrations.renameAccount(kims, "Kim's", owner)), [[accountId, "family"], [kims, "Kim's"]].sort(), "the owner renamed Kim's");
    assert.deepEqual(names(await integrations.renameAccount(kims, "Kim's mail", member)), [[accountId, "family"], [kims, "Kim's mail"]].sort(), "and Kim her own");
  });

  await context.test("are removed by an owner", async () => {
    await integrations.removeAccount(accountId, owner);
    assert.deepEqual(names(await integrations.list(member)), [[kims, "Kim's mail"]], "the owner removed Pat's");
  });

  await context.test("are removed by the member who added them, connected or not", async () => {
    // One's own account is one's own to remove, connected or not, the only one too (D-110, accountWorkflow.integration.test.js).
    await knex("plugin_accounts").where({ id: kims }).update({ status: "connected" });
    await integrations.removeAccount(kims, member);
    assert.deepEqual((await integrations.list(member)).plugins[0].accounts, []);
  });
});

// The bot's computer (D-112): one for each bot in each chat, so what a bot signs in to in one person's direct chat
// never reaches another's; a chat of several people has one everyone in it uses.
test("each chat has its own computer with a bot: two direct chats, two computers, and a chat of both one", async (context) => {
  const { knex, as, pat, kim, bot, chatOf } = await setup(context);
  const asked = [];
  const computer = { status: async (computerId) => { asked.push(computerId); return { state: "asleep" }; } };
  const bots = createBotsService(serviceDoubles({ knex, ...await startBotParts(knex, context), computer, approvals: { decide: async () => "allow" }, reply: async () => ({ text: "OK.", transcript: [] }) }));
  const say = async (chatId, person, text) => {
    const sent = await bots.chat.sendMessage(chatId, { text }, as(person));
    await bots.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(person));
  };
  const seatIn = async (chatId) => String((await knex("chat_bots").where({ conversation_id: chatId, bot_id: bot.id }).first("id")).id);
  const kims = await chatOf({ direct: { userId: kim, botId: bot.id } });
  await say(bot.conversation_id, pat, "Hello");
  await say(kims, kim, "Hello");
  assert.deepEqual([...new Set(asked)].sort(), [await seatIn(bot.conversation_id), await seatIn(kims)].sort(), "two direct chats, two computers");

  const both = await chatOf({ title: "Both", people: [pat, kim], bots: [bot.id] });
  asked.length = 0;
  // With two people in it, the bot answers whoever mentions it (R3).
  for (const person of [pat, kim]) await say(both, person, `<@bot:${bot.id}> Hello again`);
  assert.deepEqual([...new Set(asked)], [await seatIn(both)], "a chat's computer is everyone's in it");
});

// Connect apps' Tools: an action switched off for an app in the home; the home's bots skip that app for it, and leave
// the action out when no connected app still offers it. The home's owners and admins switch them, for everyone's bots in
// it (a member's switch refused: integrationsActionSwitch.test.js). One home for these, each subtest one behaviour, in order.
test("an action switched off for an app", async (context) => {
  const { knex, accountsHome: homeId, pat } = await setup(context);
  const catalogue = [
    { id: "gmail", name: "Gmail", actions: [{ id: "send_draft", name: "Send email" }, { id: "search_email", name: "Search mail" }, { id: "mail_drafts.send", name: "Send saved drafts" }] },
    { id: "outlook", name: "Outlook", actions: [{ id: "send_draft", name: "Send email" }, { id: "mail_drafts.send", name: "Send saved drafts" }] }
  ];
  const { integrations } = await startIntegrations(knex, context, { catalogue });
  const as = inHome(pat, homeId, { manages: true });
  await knex("plugin_accounts").insert([
    { user_id: pat, workspace_id: homeId, plugin_id: "gmail", name: "", status: "connected" },
    { user_id: pat, workspace_id: homeId, plugin_id: "outlook", name: "", status: "connected" }
  ]);

  await context.test("is skipped for that app while another still offers it", async () => {
    const listed = (await integrations.switchAction("gmail", "send_draft", false, as)).plugins.find((entry) => entry.id === "gmail");
    assert.deepEqual(listed.actions.map((action) => action.enabled), [false, true, true], "the switch shows, and the count drops");
    const switches = await integrations.toolSwitches(as);
    assert.deepEqual(switches.skip.send_draft, ["gmail"]);
    assert.deepEqual(switches.removed, [], "Outlook still sends");
  });

  await context.test("is dropped once no connected account offers it, and the bot is told what was switched off", async () => {
    await integrations.switchAction("outlook", "send_draft", false, as);
    const switches = await integrations.toolSwitches(as);
    assert.deepEqual(switches.removed, ["send_draft"], "no connected account sends any more, so the bot isn't offered it");
    assert.deepEqual(switches.turnedOff, ["Send email (Gmail)", "Send email (Outlook)"], "the bot is told what was switched off");
  });

  await context.test("comes back once switched on again", async () => {
    await integrations.switchAction("gmail", "send_draft", true, as);
    assert.deepEqual((await integrations.toolSwitches(as)).removed, []);
  });

  await context.test("that the app doesn't have is refused", async () => {
    await assert.rejects(integrations.switchAction("gmail", "nope", false, as), /no such action/u);
  });

  await context.test("of a grouped tool, off in every app, is no longer offered by the tool", async () => {
    // One action of a grouped tool (D-42).
    await integrations.switchAction("gmail", "mail_drafts.send", false, as);
    await integrations.switchAction("outlook", "mail_drafts.send", false, as);
    const shared = { appFor: () => ({}), attempt: async () => ({}), failed: (error) => ({ error: error.message }), account: () => undefined };
    const mailTools = buildMailTools({ ...shared, removed: (await integrations.toolSwitches(as)).removed });
    assert.deepEqual(mailTools.mailDrafts.inputSchema.shape.action.options, ["list", "read", "create", "update", "delete"]);
  });
  await knex("plugin_actions_off").where({ workspace_id: homeId }).del();
});
