import assert from "node:assert/strict";
import test from "node:test";
import { refuseWork } from "../../packages/account/src/server/meter.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, sharedNotices, startChatTurns } from "../support/botDoubles.mjs";

// Work refused inside a bot's turn that names what a person has to do (meter.js refuseWork's `ask`, D-281): one card
// in the chat for that person alone, the bot told exactly who and where, and that person's pages told of the refusal.
// Against the disposable test database, a scripted reply in place of the model and a computer that refuses its steps.

const ASK = { title: "Agree to how Mercbot uses AI", body: "Read how Mercbot uses AI for you, then agree.", actionLabel: "Review and agree", code: "ai_terms" };
const REFUSED = "Agree to how Mercbot uses AI first.";
const TOLD = "Refused: Ben has to agree to how Mercbot uses AI first. A card for Ben to do that is in this chat now, and it's " +
  "the only place to do it: say so, name no other place, and stop here. Once Ben has done it, you'll be asked to try again.";

/**
 * Anna's home with Ben, Anna's bot Chef in a private chat with both of them, and Ben asking Chef to upload a photo.
 * Each browser step Chef takes is refused with an ask for Ben (`steps` of them in its turn); with `modelRefused` the
 * reply's own model call is refused instead. Every notice to a page is kept with whose page it went to.
 */
async function setup(context, { steps = 1, modelRefused = false } = {}) {
  const told = [];
  const heard = [];
  const notices = sharedNotices();
  const who = { ben: "" };
  const refused = () => refuseWork(REFUSED, { code: "ai_terms_required", ask: { userId: who.ben, ...ASK } });
  const computer = {
    status: async () => ({ state: "awake" }),
    screenshot: async () => null,
    hold: async () => {},
    act: async () => {
      throw refused();
    }
  };
  const kit = await startChatTurns(context, {
    computer,
    notices,
    reply: async (_bot, _history, tools) => {
      if (modelRefused) throw refused();
      for (let step = 0; step < steps; step += 1) {
        told.push(await tools.useWebPage.execute({ instruction: "Upload the photo", file: "/files/chat/photo.png", final: false }));
      }
      return { text: "Ben has to agree first, on the card here.", transcript: [] };
    }
  });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  who.ben = ben;
  for (const person of [anna, ben]) notices.subscribe("bots", person, (event) => heard.push({ person, ...event }));
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, kind: "private", people: [anna, ben], bots: [chef], madeBy: anna });
  const as = (person) => kit.as(person, homeId);
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Chef, upload my photo" }, as(ben));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as(ben));
  await kit.drain();
  const cards = await kit.knex("messages").where({ conversation_id: chat, kind: "choice" }).orderBy("id");
  return { ...kit, anna, ben, chat, as, told, heard, cards };
}

/** An ask card as the chat keeps it, for Ben. */
const benCard = (ben) => ({
  purpose: "ask",
  question: ASK.title,
  subline: ASK.body,
  options: [ASK.actionLabel],
  multi: false,
  chosen: null,
  ask: { code: ASK.code },
  for: { id: ben, name: "Ben" }
});

// The default refusal, set up once: each thing it leaves is a subtest of its own, so one that breaks fails alone.
test("a browser step refused with an ask", async (context) => {
  const { ben, anna, chat, as, turns, told, cards, heard } = await setup(context);

  await context.test("leaves one card in the chat for the person it names", () => {
    assert.deepEqual(cards.map(({ body: { authorName: _name, ...body } }) => body), [benCard(ben)]);
  });

  await context.test("tells the bot who has to do what, and that the card is in this chat", () => {
    assert.deepEqual(told, [{ error: TOLD }]);
  });

  await context.test("is told to the pages of the person it names, and no one else's", () => {
    assert.deepEqual(heard.filter((event) => event.type === "refused"), [{ person: ben, type: "refused", chatId: String(chat) }]);
  });

  // Last, as it is the one that tries a write (refused, so nothing changes).
  await context.test("leaves a card a member it isn't for can't answer", async () => {
    await assert.rejects(turns.chat.answerChoice(chat, String(cards[0].id), [ASK.actionLabel], as(anna)),
      { statusCode: 403, code: "bots_waiting_for_other", message: "This is waiting for Ben's OK." });
  });
});

test("a second refused step in the same turn leaves no second card", async (context) => {
  const { told, cards } = await setup(context, { steps: 2 });
  assert.deepEqual([told.length, cards.length], [2, 1]);
});

test("a reply whose own model call is refused with an ask leaves the card for its person instead of the paused line", async (context) => {
  const { knex, ben, chat, cards } = await setup(context, { modelRefused: true });
  const lines = await knex("messages").where({ conversation_id: chat, kind: "event" }).whereRaw("body->>'text' = ?", [REFUSED]);
  assert.deepEqual([cards.map(({ body: { authorName: _name, ...body } }) => body), lines.length], [[benCard(ben)], 0]);
});

/** Ben writes to Chef again, and Chef's turn meets the same refusal; the chat's ask cards after, oldest first. */
async function writesAgain({ turns, knex, chat, as, ben, drain }) {
  const sent = await turns.chat.sendMessage(chat, { text: "Chef, please upload it now" }, as(ben));
  await turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as(ben));
  await drain();
  return knex("messages").where({ conversation_id: chat, kind: "choice" }).orderBy("id");
}

test("writing again while the person's ask card is open leaves it open, with its button", async (context) => {
  const kit = await setup(context, { modelRefused: true });
  const [card] = await writesAgain(kit);
  assert.equal(card.body.inactive, undefined);
});

test("a later turn refused with the same ask while its card is open posts no second card", async (context) => {
  const kit = await setup(context, { modelRefused: true });
  const cards = await writesAgain(kit);
  assert.deepEqual(cards.map((card) => String(card.id)), [String(kit.cards[0].id)]);
});

test("a later turn's browser step refused with the same ask while its card is open posts no second card", async (context) => {
  const kit = await setup(context);
  const cards = await writesAgain(kit);
  assert.deepEqual([cards.map((card) => String(card.id)), kit.told.at(-1)], [[String(kit.cards[0].id)], { error: TOLD }]);
});

test("once the person did what their card asked, the same refusal later posts a new card", async (context) => {
  const kit = await setup(context, { modelRefused: true });
  await kit.knex("messages").where({ id: kit.cards[0].id }).update({ body: { ...kit.cards[0].body, chosen: ASK.actionLabel } });
  const cards = await writesAgain(kit);
  assert.equal(cards.length, 2);
});
