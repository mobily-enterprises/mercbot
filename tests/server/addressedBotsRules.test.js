import assert from "node:assert/strict";
import test from "node:test";
import { addressedBots, addressedFor } from "../../packages/bots/src/server/addressedBots.js";

// Who a person's message is for (addressedBots.js, R3, D-129, D-174, D-193), rule by rule, on plain rows: the bots it
// calls, every bot when one person is in the chat, the bots that decide when the chat's bots join in, and the bot the
// person is carrying on with (talkingWith, read from the chat's messages, here a stand-in for the turns' read).
// joinInChats.integration.test.js runs the same rules through a chat's replies, with the decisions and turns they start.

const STUDIO = { bot_id: "7", name: "Studio" };
const CHORUS = { bot_id: "8", name: "Chorus" };
const ATLAS = { bot_id: "9", name: "Atlas" };
const GONE = { bot_id: "10", name: "Bo", archived_at: "2026-11-30" };
const BOTS = [STUDIO, CHORUS, ATLAS];
const PAT = { user_id: "1", name: "Pat" };
const BEN = { user_id: "2", name: "Ben Rossi" };
const TWO = [PAT, BEN];
const from = (text, extra = {}) => ({ authorUserId: "1", body: { text, ...extra } });
const names = (bots) => bots.map((bot) => (bot.mayPass ? `${bot.name}?` : bot.name));

test("alone in a chat, a person's message is for every live bot, in order, an archived one never", () => {
  assert.deepEqual(names(addressedBots(from("Any plumbers?"), { people: [PAT], bots: [STUDIO, GONE, CHORUS] })), ["Studio", "Chorus"]);
});

test("alone in a chat, a message that @-mentions bots is for those bots alone", () => {
  assert.deepEqual(names(addressedBots(from("<@bot:8> and <@bot:9>, any plumbers?"), { people: [PAT], bots: BOTS })), ["Chorus", "Atlas"]);
});

test("alone in a chat, a message naming a bot as a word is still for every bot", () => {
  assert.deepEqual(names(addressedBots(from("Chorus, any plumbers?"), { people: [PAT], bots: BOTS })), ["Studio", "Chorus", "Atlas"]);
});

test("<@everyone> is for every live bot, none of which may pass", () => {
  assert.deepEqual(names(addressedBots(from("<@everyone> morning"), { people: TWO, bots: [...BOTS, GONE], joinIn: true, talkingWith: "7" })),
    ["Studio", "Chorus", "Atlas"]);
});

test("a message saying \"bots\" as a word, in any case, is for every live bot, none of which may pass, joining in or not (D-316)", () => {
  assert.deepEqual(names(addressedBots(from("Hey bots, are you ready?"), { people: TWO, bots: [...BOTS, GONE], joinIn: true, talkingWith: "7" })),
    ["Studio", "Chorus", "Atlas"]);
  assert.deepEqual(names(addressedBots(from("BOTS, are you there"), { people: TWO, bots: BOTS })), ["Studio", "Chorus", "Atlas"]);
});

test("a message that calls a bot and says \"bots\" is for that bot alone, as any call is (D-193)", () => {
  assert.deepEqual(names(addressedBots(from("<@bot:8> tell the other bots"), { people: TWO, bots: BOTS, joinIn: true })), ["Chorus"]);
  assert.deepEqual(names(addressedBots(from("Studio, which bots should I add?"), { people: TWO, bots: BOTS })), ["Studio"]);
  assert.deepEqual(names(addressedBots(from("<@bot:8> and the other bots?"), { people: [PAT], bots: BOTS })), ["Chorus"]);
});

test("a word that only contains \"bots\", or \"bot\" alone, calls no bot", () => {
  assert.deepEqual(addressedBots(from("robots and botsford, hey bot"), { people: TWO, bots: BOTS }), []);
  assert.deepEqual(names(addressedBots(from("robots and botsford, hey bot"), { people: TWO, bots: BOTS, joinIn: true })),
    ["Studio?", "Chorus?", "Atlas?"]);
});

test("with several people, a bot named as a word, in any case, is called; a word that only contains its name isn't", () => {
  assert.deepEqual(names(addressedBots(from("what does chorus think?"), { people: TWO, bots: BOTS })), ["Chorus"]);
  assert.deepEqual(names(addressedBots(from("Studio's sketch is good"), { people: TWO, bots: BOTS })), ["Studio"]);
  assert.deepEqual(names(addressedBots(from("The Studios are closed, Choruses too"), { people: TWO, bots: BOTS })), []);
});

test("with several people, a bot @-mentioned is called, and its name inside the mention isn't read as a word", () => {
  assert.deepEqual(names(addressedBots(from("<@bot:9> check the sketch"), { people: TWO, bots: BOTS })), ["Atlas"]);
  assert.deepEqual(names(addressedBots(from("check <@bot:8>"), { people: TWO, bots: [{ bot_id: "11", name: "bot" }, CHORUS] })), ["Chorus"]);
});

test("with several people, the bot whose message is replied to is called", () => {
  assert.deepEqual(names(addressedBots(from("and Saturday?", { replyTo: { id: "40", botId: "8" } }), { people: TWO, bots: BOTS })), ["Chorus"]);
});

test("a message that calls bots is for those alone, in the chat's order: the others stay out, joining in or awake (D-193)", () => {
  const message = from("Atlas and Studio, check this");
  assert.deepEqual(names(addressedBots(message, { people: TWO, bots: BOTS, joinIn: true, talkingWith: "8" })), ["Studio", "Atlas"]);
  assert.deepEqual(names(addressedBots(message, { people: TWO, bots: BOTS, awake: new Set(["8"]) })), ["Studio", "Atlas"]);
});

test("an archived bot named or mentioned is never called", () => {
  assert.deepEqual(names(addressedBots(from("Bo, <@bot:10> are you there?"), { people: TWO, bots: [STUDIO, GONE] })), []);
});

test("with the bots joining in, a message that calls no bot reaches every live bot, in order, each deciding", () => {
  assert.deepEqual(names(addressedBots(from("lunch at one?"), { people: TWO, bots: [STUDIO, GONE, CHORUS, ATLAS], joinIn: true })),
    ["Studio?", "Chorus?", "Atlas?"]);
});

test("with the bots not joining in and none awake, a message that calls no bot is for no bot", () => {
  assert.deepEqual(addressedBots(from("lunch at one?"), { people: TWO, bots: BOTS, talkingWith: "7" }), []);
});

test("the bot the person is carrying on with answers without deciding, in its place among the others that decide", () => {
  assert.deepEqual(names(addressedBots(from("and outdoors"), { people: TWO, bots: BOTS, joinIn: true, talkingWith: "8" })), ["Studio?", "Chorus", "Atlas?"]);
});

test("a message turning to another person by name, or by the first word of it, isn't carried on to the bot", () => {
  for (const text of ["Ben Rossi, what do you think?", "what do you think, ben?"]) {
    assert.deepEqual(names(addressedBots(from(text), { people: TWO, bots: BOTS, joinIn: true, talkingWith: "8" })), ["Studio?", "Chorus?", "Atlas?"], text);
  }
});

test("a message @-mentioning another person, or replying to a person's message, isn't carried on to the bot", () => {
  for (const message of [from("<@person:2> thoughts?"), from("thoughts?", { replyTo: { id: "41" } })]) {
    assert.deepEqual(names(addressedBots(message, { people: TWO, bots: BOTS, joinIn: true, talkingWith: "8" })), ["Studio?", "Chorus?", "Atlas?"]);
  }
});

test("the person's own name, a one-letter first name or a person not in the chat doesn't turn the message away from the bot", () => {
  const people = [PAT, { user_id: "4", name: "J Smith" }];
  for (const text of ["Pat here again", "j, as in the letter", "Kim would like it"]) {
    assert.deepEqual(names(addressedBots(from(text), { people, bots: BOTS, joinIn: true, talkingWith: "8" })), ["Studio?", "Chorus", "Atlas?"], text);
  }
});

/**
 * A stand-in for the turns' read (turns.messages): the chat's text messages before `beforeId`, newest first, up to the
 * limit asked, and each read it was asked for.
 */
function chatOf(messages) {
  const reads = [];
  const turns = {
    messages: async (chatId, filter, options) => {
      reads.push({ chatId, filter, options });
      return messages.filter((message) => Number(message.id) < Number(filter.beforeId)).sort((a, b) => b.id - a.id).slice(0, options.limit);
    }
  };
  return { turns, reads };
}
const person = (id, userId, text, extra = {}) => ({ id, role: "user", authorUserId: userId, body: { text, ...extra } });
const botReply = (id, botId, answers, extra = {}) => ({ id, role: "bot", authorBotId: botId, body: { text: "Sure.", answers, ...extra } });
const asked = (id, text = "and outdoors") => ({ id, role: "user", authorUserId: "1", body: { text } });
const forOn = (turns, message, people = TWO) => addressedFor(turns, "50", message, { people, bots: BOTS, joinIn: true }, {});

test("the bot whose reply to the person is the latest carries on with them, past their own messages since", async () => {
  const { turns, reads } = chatOf([person(1, "1", "Chorus, plan it"), botReply(2, "8", 1), person(3, "1", "it's in June")]);
  assert.deepEqual(names(await forOn(turns, asked(4))), ["Studio?", "Chorus", "Atlas?"]);
  assert.deepEqual(reads, [{ chatId: "50", filter: { kind: "text", beforeId: "4" }, options: { newestFirst: true, limit: 12 } }], "one read of 12");
});

test("another person's message since the bot's reply ends carrying on", async () => {
  const { turns } = chatOf([person(1, "1", "Chorus, plan it"), botReply(2, "8", 1), person(3, "2", "Looks good")]);
  assert.deepEqual(names(await forOn(turns, asked(4))), ["Studio?", "Chorus?", "Atlas?"]);
});

test("the person's own message since that turned to another person ends carrying on", async () => {
  const { turns } = chatOf([person(1, "1", "Chorus, plan it"), botReply(2, "8", 1), person(3, "1", "Ben, ideas?")]);
  assert.deepEqual(names(await forOn(turns, asked(4))), ["Studio?", "Chorus?", "Atlas?"]);
});

test("a bot's reply to a bot, a hand-back, a routine's or a discussion's is passed over for the reply before it", async () => {
  for (const extra of [{ answersBot: true }, { handBack: true }, { routine: "3" }, { discussion: "4" }]) {
    const { turns } = chatOf([person(1, "1", "Chorus, plan it"), botReply(2, "8", 1), botReply(3, "7", 1, extra)]);
    assert.deepEqual(names(await forOn(turns, asked(4))), ["Studio?", "Chorus", "Atlas?"], JSON.stringify(extra));
  }
});

test("the latest reply answering another person's message carries nothing on", async () => {
  const { turns } = chatOf([person(1, "2", "Chorus, plan it"), botReply(2, "8", 1)]);
  assert.deepEqual(names(await forOn(turns, asked(3))), ["Studio?", "Chorus?", "Atlas?"]);
});

test("a reply whose message it answered is older than the twelve read carries nothing on", async () => {
  const { turns } = chatOf([person(1, "1", "Chorus, plan it"), ...Array.from({ length: 11 }, (_, at) => person(2 + at, "1", `more ${at}`)), botReply(13, "8", 1)]);
  assert.deepEqual(names(await forOn(turns, asked(14))), ["Studio?", "Chorus?", "Atlas?"]);
});

test("nothing is read for a chat of one person, for a bot's message, or with the bots not joining in and none awake", async () => {
  const { turns, reads } = chatOf([person(1, "1", "Chorus, plan it"), botReply(2, "8", 1)]);
  await addressedFor(turns, "50", asked(3), { people: [PAT], bots: BOTS, joinIn: true }, {});
  await addressedFor(turns, "50", { ...botReply(3, "7", 1), role: "bot" }, { people: TWO, bots: BOTS, joinIn: true }, {});
  await addressedFor(turns, "50", asked(3), { people: TWO, bots: BOTS, awake: new Set() }, {});
  assert.deepEqual(reads, []);
  assert.deepEqual(names(await addressedFor(turns, "50", asked(3), { people: TWO, bots: BOTS, awake: new Set(["8"]) }, {})), ["Chorus"],
    "off, with the bot it talks with awake: read, and that bot answers");
});
