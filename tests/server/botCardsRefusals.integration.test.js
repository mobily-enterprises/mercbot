import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A person's answers on a bot's cards refused before anything happens (botCards.js, R4): a question no longer open or
// answered with no valid pick, a secure form sent empty or with no form on the bot's page, and a draft sent empty or to
// no address. Each refusal says what's wrong in words the person reads, and the card waits as it was: nothing is typed,
// claimed or sent. Against the disposable test database, in Pat's own chat with Pat's bot.

/**
 * Pat's chat with Pat's bot, whose computer fills a form as `filled` says and whose connected apps note each read; `card`
 * posts the bot's card of a kind, for Pat.
 */
async function setup(context, { filled = ["username", "password"] } = {}) {
  const fills = [];
  const reached = [];
  const kit = await startChatTurns(context, {
    computer: { fill: async (_computerId, values) => (fills.push(values), { filled, url: "", screenshot: "s" }) },
    integrations: {
      toolSwitches: async () => (reached.push("toolSwitches"), { skip: {}, removed: [], turnedOff: [], connected: [] }),
      reachableAccounts: async () => (reached.push("reachableAccounts"), []),
      connections: { accessToken: async () => (reached.push("accessToken"), null) }
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Helper"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const card = (kind, body) => seedMessage(kit.knex, { homeId, chatId: chat, botId: bot, kind, body: { ...body, for: { id: pat, name: "Pat" } } });
  const bodyOf = async (id) => (await kit.knex("messages").where({ id }).first()).body;
  return { ...kit, pat, chat, card, bodyOf, fills, reached, asPat: kit.as(pat, homeId) };
}

const QUESTION = { purpose: "question", question: "Tea or coffee?", options: ["Tea", "Coffee"], multi: false, chosen: null };
const CLOSED = { statusCode: 409, code: "bots_question_closed", message: "That question isn't open any more." };
const NO_PICK = { statusCode: 400, code: "bots_choice_missing", message: "Choose an option first." };

test("a question answered already is refused as no longer open, and keeps its first answer", async (context) => {
  const { turns, chat, card, bodyOf, asPat } = await setup(context);
  const id = await card("choice", QUESTION);
  await turns.chat.answerChoice(chat, id, ["Tea"], asPat);
  await assert.rejects(turns.chat.answerChoice(chat, id, ["Coffee"], asPat), CLOSED);
  assert.equal((await bodyOf(id)).chosen, "Tea");
});

test("a question made inactive is refused as no longer open, and stays unanswered", async (context) => {
  const { turns, chat, card, bodyOf, asPat } = await setup(context);
  const id = await card("choice", { ...QUESTION, inactive: true });
  await assert.rejects(turns.chat.answerChoice(chat, id, ["Tea"], asPat), CLOSED);
  assert.equal((await bodyOf(id)).chosen, null);
});

test("a bot's name card is refused as a question no longer open", async (context) => {
  const { turns, chat, card, bodyOf, asPat } = await setup(context);
  const id = await card("choice", { ...QUESTION, purpose: "bot-name" });
  await assert.rejects(turns.chat.answerChoice(chat, id, ["Tea"], asPat), CLOSED);
  assert.equal((await bodyOf(id)).chosen, null);
});

test("an answer picking none of the card's options is refused, asking to choose one", async (context) => {
  const { turns, chat, card, bodyOf, asPat } = await setup(context);
  const id = await card("choice", QUESTION);
  await assert.rejects(turns.chat.answerChoice(chat, id, ["Juice"], asPat), NO_PICK);
  await assert.rejects(turns.chat.answerChoice(chat, id, [], asPat), NO_PICK);
  assert.equal((await bodyOf(id)).chosen, null);
});

test("two picks on a card of one pick are refused, asking to choose one", async (context) => {
  const { turns, chat, card, bodyOf, asPat } = await setup(context);
  const id = await card("choice", QUESTION);
  await assert.rejects(turns.chat.answerChoice(chat, id, ["Tea", "Coffee"], asPat), NO_PICK);
  assert.equal((await bodyOf(id)).chosen, null);
});

test("a secure form sent with no password or no code is refused, asking to fill it in, and nothing is typed", async (context) => {
  const { turns, chat, card, bodyOf, fills, asPat } = await setup(context);
  const login = await card("secure_form", { site: "shop.example", form: "login", status: "pending" });
  const code = await card("secure_form", { site: "shop.example", form: "code", status: "pending" });
  const empty = { statusCode: 400, code: "bots_form_empty", message: "Fill in the form first." };
  await assert.rejects(turns.chat.settleSecureForm(chat, login, { action: "submit", username: "pat", password: "" }, asPat), empty);
  await assert.rejects(turns.chat.settleSecureForm(chat, code, { action: "submit", code: "" }, asPat), empty);
  assert.deepEqual([(await bodyOf(login)).status, (await bodyOf(code)).status, fills], ["pending", "pending", []]);
});

test("a secure form whose bot's page has no form to fill is refused, and open again", async (context) => {
  const { turns, pat, chat, card, bodyOf, fills, asPat } = await setup(context, { filled: [] });
  const login = await card("secure_form", { site: "shop.example", form: "login", status: "pending" });
  await assert.rejects(turns.chat.settleSecureForm(chat, login, { action: "submit", username: "pat", password: "pw-for-test" }, asPat), {
    statusCode: 409,
    code: "bots_form_missing",
    message: "The bot's page has no form to fill in right now."
  });
  assert.equal(fills.length, 1, "it tried the page once");
  assert.deepEqual(await bodyOf(login), { site: "shop.example", form: "login", status: "pending", for: { id: pat, name: "Pat" } });
});

const MAIL = { from: "pat@example.com", via: "Gmail", to: "Kim <kim@example.com>", subject: "Saturday", text: "See you at 10.", status: "pending" };
const NO_ADDRESS = { statusCode: 400, code: "bots_draft_recipient_missing", message: "This draft has no email address to send to. Ask the bot to add one." };

test("a draft sent with its words emptied is refused as empty, and waits as it was", async (context) => {
  const { turns, chat, card, bodyOf, reached, asPat } = await setup(context);
  const id = await card("draft", MAIL);
  await assert.rejects(turns.chat.settleDraft(chat, id, { action: "send", text: "   " }, asPat), {
    statusCode: 400,
    code: "bots_draft_empty",
    message: "The draft is empty."
  });
  assert.deepEqual([(await bodyOf(id)).status, (await bodyOf(id)).text, reached], ["pending", "See you at 10.", []]);
});

test("a mail draft whose To holds no address is refused, and nothing is claimed or sent", async (context) => {
  const { turns, chat, card, bodyOf, reached, asPat } = await setup(context);
  const id = await card("draft", MAIL);
  await assert.rejects(turns.chat.settleDraft(chat, id, { action: "send", to: "Kim" }, asPat), NO_ADDRESS);
  assert.deepEqual([(await bodyOf(id)).status, (await bodyOf(id)).to, reached], ["pending", "Kim <kim@example.com>", []]);
});

test("a Sedna draft whose To holds no address is refused, and nothing is claimed or sent", async (context) => {
  const { turns, chat, card, bodyOf, reached, asPat } = await setup(context);
  const id = await card("draft", { from: "Pat · Chartering (Sedna)", to: "Kim Broker", text: "Laycan works.", status: "pending", sedna: { team: { id: "11", name: "Chartering" } } });
  await assert.rejects(turns.chat.settleDraft(chat, id, { action: "send" }, asPat), NO_ADDRESS);
  assert.deepEqual([(await bodyOf(id)).status, reached], ["pending", []]);
});
