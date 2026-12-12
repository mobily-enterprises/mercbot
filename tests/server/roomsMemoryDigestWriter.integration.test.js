import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createBackgroundWork } from "../../packages/bots/src/server/backgroundWork.js";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { createRoomsMemory } from "../../packages/bots/src/server/roomsMemory.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A bot's rooms memory as the product writes it (roomsMemory.js, D-113), through its own call to the background model,
// which here is Mercbot's stand-in model (tools/standInModel.mjs: it writes a digest as the chats' headings and lines
// it was handed): the call asks for at most the digest's ceiling, 20,000 tokens; a digest past it is cut before the
// first chat's section that goes over; and what a refresh hands the model shares its 48,000 tokens between the chats
// with new lines, each read newest first up to its share.

const DIGEST_RULES = "You keep a bot's memory of the public rooms it is in";

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

/** The digest requests the stand-in has had since `from`. */
const digestRequests = (from) => standIn.requests.slice(from).filter((request) => String(request.messages?.[0]?.content).startsWith(DIGEST_RULES));

/**
 * A home with Anna and Ben, their bot Chef, and the rooms memory as the bots service makes it, its model the stand-in's.
 * `chat(title, texts, { archived })` is a public chat of theirs with Chef, with Anna's messages; `refresh()` refreshes
 * Chef's memory and answers its digest and the request the model was sent.
 */
async function home(context) {
  const kit = await startChatTurns(context);
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const background = createBackgroundWork();
  kit.cleanup.after(() => background.drain(10000));
  const roomsMemory = createRoomsMemory({
    records: kit.records,
    systemContext: kit.systemContext,
    workspaces: { findById: async (id) => kit.knex("workspaces").where({ id }).first() },
    model: createChatModel(testServerEnv({
      APP_ENV: "test",
      AI_ECONOMY_PROVIDER: "deepinfra",
      AI_ECONOMY_API_KEY: "stand-in-key",
      MERCBOT_TEST_AI_URL: standIn.url
    })),
    meter: kit.meter,
    background
  });
  const homeOptions = { context: kit.systemContext("rooms memory writer test").forWorkspace(homeId) };

  async function chat(title, texts, { archived = false } = {}) {
    const { id } = await seedChat(kit.knex, { homeId, title, people: [anna, ben], bots: [chef], madeBy: anna });
    const ids = texts.length ? await seedMessages(kit.knex, { homeId, chatId: id, rows: texts.map((text) => ({ userId: anna, body: { text, authorName: "Anna" } })) }) : [];
    if (archived) await kit.knex("conversations").where({ id }).update({ archived_at: kit.knex.fn.now() });
    // Every line of a chat is written in one statement, so at one minute, as the digest's input dates it.
    const [first] = ids.length ? await kit.knex("messages").where({ id: ids[0] }).select("created_at") : [];
    const minute = first ? new Date(first.created_at).toISOString().slice(0, 16).replace("T", " ") : null;
    return { id, ids, line: (text) => `[${minute} UTC · Anna]: ${text}` };
  }

  async function refresh() {
    const from = standIn.requests.length;
    await kit.records.roomsMemory.ask([{ botId: chef, minutes: 0 }], {}, homeOptions);
    assert.equal(await roomsMemory.runner.runOne(), true, "the refresh ran");
    const [request, ...more] = digestRequests(from);
    assert.ok(request, "the model was asked");
    assert.equal(more.length, 0, "one call to the model");
    return { digest: await kit.records.roomsMemory.digestOf(chef, homeOptions), request };
  }
  return { chat, refresh };
}

/** A line of a chat, numbered, `length` characters long. */
const numbered = (number, length) => `Line ${String(number).padStart(3, "0")} `.padEnd(length, "x");
/** A chat's section of what the model was handed, by its heading: its lines after "In it". */
function sectionOf(request, heading) {
  const content = String(request.messages.at(-1).content);
  const section = content.split("\n\n").find((part) => part.startsWith(`${heading}\n`));
  assert.ok(section, `${heading} was handed to the model`);
  return section.split("\n").slice(2);
}

test("a bot's digest is the background model's answer to a call for at most 20,000 tokens", async (context) => {
  const f = await home(context);
  const garden = await f.chat("Garden", ["Tomatoes on the fourteenth"]);
  const { digest, request } = await f.refresh();
  assert.equal(request.max_tokens, 20000);
  assert.equal(digest.text, `## Garden\n${garden.line("Tomatoes on the fourteenth")}`);
  assert.equal(digest.tokens, Math.ceil(digest.text.length / 4));
});

test("a digest past 20,000 tokens is cut before the first chat's section that goes over", async (context) => {
  const f = await home(context);
  // Three chats of 50 lines of 600 characters (the 31 of a line's time and speaker, and 569 of words): each section
  // about 30,000 characters, the three past the ceiling's 80,000, which the first two are within.
  const chats = new Map();
  for (const title of ["Alpha", "Beta", "Gamma"]) {
    chats.set(title, await f.chat(title, Array.from({ length: 50 }, (_, index) => numbered(index + 1, 569))));
  }
  const { digest, request } = await f.refresh();
  // The stand-in answers each chat's heading and lines, in the order it was handed them (newest activity first).
  const order = [...String(request.messages.at(-1).content).matchAll(/^## (\w+)$/gmu)].map((match) => match[1]);
  assert.deepEqual([...order].sort(), ["Alpha", "Beta", "Gamma"]);
  const sections = order.map((title) => [`## ${title}`, ...chats.get(title).ids.map((_, index) => chats.get(title).line(numbered(index + 1, 569)))].join("\n"));
  assert.ok(sections.join("\n").length > 80000 && sections.slice(0, 2).join("\n").length <= 80000, "the third section is the one past the ceiling");
  assert.equal(digest.text, sections.slice(0, 2).join("\n"));
  assert.equal(digest.tokens, Math.ceil(digest.text.length / 4));
});

test("a refresh shares what it hands the model between the chats with new lines, each read newest first up to its share", async (context) => {
  const f = await home(context);
  // Two chats with new lines share 48,000 tokens, 96,000 characters each: Big's 200 lines of 600 characters are
  // 120,000, so its newest 160 are handed; Small's three all are. Old, archived, has nothing new.
  const big = await f.chat("Big", Array.from({ length: 200 }, (_, index) => numbered(index + 1, 569)));
  const small = await f.chat("Small", ["Short 1", "Short 2", "Short 3"]);
  await f.chat("Old", [], { archived: true });
  const { digest, request } = await f.refresh();

  assert.deepEqual(sectionOf(request, "## Big"), Array.from({ length: 160 }, (_, index) => big.line(numbered(index + 41, 569))));
  assert.deepEqual(sectionOf(request, "## Small"), ["Short 1", "Short 2", "Short 3"].map(small.line));
  assert.deepEqual(sectionOf(request, "## Old (archived)"), ["(nothing new)"]);
  // Each chat read is read up to its newest line from now on; a chat with nothing new keeps no place.
  assert.deepEqual(digest.covers, { [big.id]: big.ids.at(-1), [small.id]: small.ids.at(-1) });
});
