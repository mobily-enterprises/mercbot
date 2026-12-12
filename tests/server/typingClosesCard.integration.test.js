import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// Typing past a card (R4, amended 2026-12-12 in D-112): a person's message closes their own newest open choice card,
// marked inactive, wherever it is in the chat; another person's card stays theirs, and so do the person's older open
// cards and the ones answered already. Against the disposable test database, each test in a home of its own.

/**
 * A room of Pat and Kim with the bot Ada, a choice card of Ada's for each of `cards` (`{ for, chosen }`, oldest first,
 * `for` "pat" or "kim"), and `write(person, text)`, which sends their message and answers its messages.
 */
async function roomWithCards(context, cards, { direct = false } = {}) {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const people = { pat: { id: pat, name: "Pat" }, kim: { id: kim, name: "Kim" } };
  const { id: chat } = direct
    ? await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: ada } })
    : await seedChat(kit.knex, { homeId, people: [pat, kim], bots: [ada] });
  const ids = await seedMessages(kit.knex, {
    homeId,
    chatId: chat,
    rows: cards.map((card, index) => ({
      botId: ada,
      kind: "choice",
      body: {
        purpose: "question",
        question: `Question ${index + 1}?`,
        options: ["Yes", "No"],
        chosen: card.chosen ?? null,
        ...(card.for ? { for: people[card.for] } : {})
      }
    }))
  });
  const write = async (person, text) =>
    (await kit.turns.chat.sendMessage(chat, { text, clientId: `t-${Date.now()}-${Math.random()}` }, kit.as(people[person].id, homeId))).messages;
  /** Which of the cards are closed by typing, as `true`/`false`, oldest first. */
  const closed = async () => (await kit.knex("messages").whereIn("id", ids).orderBy("id").pluck("body")).map((body) => body.inactive === true);
  return { kit, chat, ids, write, closed };
}

test("typing closes the person's own newest open card though another person's card is newer", async (context) => {
  const { ids, write, closed } = await roomWithCards(context, [{ for: "pat" }, { for: "kim" }]);
  const answer = await write("pat", "Actually, let's leave it.");

  assert.deepEqual(await closed(), [true, false]);
  assert.deepEqual(answer.slice(0, -1).map((message) => [message.id, message.body.inactive]), [[ids[0], true]], "the closed card comes back with the message");
});

test("typing closes the person's own newest open card though a card of theirs answered since is newer", async (context) => {
  const { write, closed } = await roomWithCards(context, [{ for: "pat" }, { for: "pat", chosen: "Yes" }]);
  await write("pat", "One more thing.");

  assert.deepEqual(await closed(), [true, false]);
});

test("typing closes only the person's newest open card, not their older ones", async (context) => {
  const { write, closed } = await roomWithCards(context, [{ for: "pat" }, { for: "pat" }]);
  await write("pat", "Never mind.");

  assert.deepEqual(await closed(), [false, true]);
});

test("typing leaves another person's open card open", async (context) => {
  const { write, closed } = await roomWithCards(context, [{ for: "kim" }]);
  await write("pat", "Hello.");

  assert.deepEqual(await closed(), [false]);
});

test("in a one-to-one chat, typing closes the bot's newest open card that names no one, the chat's person's", async (context) => {
  const { write, closed } = await roomWithCards(context, [{}, { chosen: "No" }], { direct: true });
  await write("pat", "Skip that.");

  assert.deepEqual(await closed(), [true, false]);
});
