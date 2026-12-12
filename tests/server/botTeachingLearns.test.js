import assert from "node:assert/strict";
import test from "node:test";
import { refuseWork } from "../../packages/account/src/server/meter.js";
import { createBotTeaching } from "../../packages/bots/src/server/botTeaching.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";

// What a bot says as it learns from a recorded demonstration (botTeaching.js): when learning fails, a sentence that
// offers to record it again, or a paused home's own words (D-73); when it learns a skill that takes an input, what it'll
// ask for next time and what it was this time. Either way the recording is deleted from the finished message and the bot
// stops working. The chat's records, its computer and the notices are the edges, stand-ins answering as they do; the
// writer (writeSkill) is the model's.

// A demonstration as the computer's recorder gives it: a search on example.com.
const DEMO = Object.freeze([
  { at: 0, type: "page", url: "https://www.example.com/", title: "Example" },
  { at: 4, type: "input", tag: "input", label: "Search", value: "kittens", url: "https://www.example.com/" },
  { at: 7, type: "page", url: "https://www.example.com/s?q=kittens", title: "Results for kittens" }
]);

// Ben (10) in home 1, teaching Tripbot (bot 7, seat 30) in chat 5.
const AS_BEN = requestContextOptions({ user: { id: "10" }, workspace: { id: "1", slug: "home-1" }, membership: { roleSid: "member" }, permissions: [] });

/** Ben finishes recording in chat 5, and Tripbot learns with `writeSkill`; answers what it posted and what was told. */
async function learnWith(writeSkill) {
  const stored = new Map();
  const posted = [];
  const told = [];
  const pending = [];
  const records = {
    directory: {
      chatBotOf: async () => ({ id: "30" }),
      findBot: async () => ({ name: "Tripbot" })
    },
    chats: { people: async () => [{ user_id: "10" }, { user_id: "11" }] },
    messages: {
      append: async (_chatId, list) => list.map((message) => {
        const id = String(stored.size + 1);
        stored.set(id, message.body);
        if (message.role === "bot") posted.push(message.body.text);
        return { id, ...message };
      }),
      messageById: async (id) => (stored.has(id) ? { id, body: stored.get(id) } : null),
      setBody: async (id, body) => {
        stored.set(id, body);
      }
    }
  };
  const teaching = createBotTeaching({
    records,
    computer: {
      status: async () => ({ control: { userId: "10" } }),
      stopRecording: async () => ({ events: DEMO }),
      handBack: async () => ({ messages: [] })
    },
    integrations: { createSkill: async (skill) => ({ id: "77", name: skill.name }) },
    notices: { publishEach: async (_topic, keys, event) => { told.push({ keys, event }); } },
    background: { add: (work) => pending.push(work) },
    writeSkill
  });
  const { messages } = await teaching.stopTeaching("5", "7", {}, AS_BEN);
  await Promise.all(pending);
  const finished = stored.get(messages[0].id);
  const working = told.filter((notice) => notice.event.type === "working").map((notice) => notice.event.working);
  return { posted, finished, working };
}

const STARTED = ["Got your recording, thanks. Pulling it up now.", "You worked on example.com and ended up on \"Results for kittens\"."];

test("learning that fails says so and offers to record it again, deletes the recording and stops working", async () => {
  const { posted, finished, working } = await learnWith(async () => {
    throw new Error("The model didn't answer.");
  });
  assert.deepEqual(posted, [...STARTED, "I couldn't learn from that recording this time. Want to record it again?"]);
  assert.deepEqual(finished, { text: "I've finished recording. Please learn from it.", chip: "Learn from the recording" });
  assert.deepEqual(working, [true, true, false]);
});

test("learning refused because the home is paused says what a paused home says", async () => {
  const paused = "Your home is paused, so I can't do AI work right now. An owner can resume it in Spending.";
  const { posted, finished, working } = await learnWith(async () => {
    throw refuseWork("The home's AI work is paused.", { code: "account_home_paused", notice: paused });
  });
  assert.deepEqual(posted, [...STARTED, paused]);
  assert.deepEqual(finished, { text: "I've finished recording. Please learn from it.", chip: "Learn from the recording" });
  assert.deepEqual(working, [true, true, false]);
});

test("a learned skill that takes an input says what it'll ask for next time, and what it was this time", async () => {
  const { posted } = await learnWith(async () => ({
    name: "Search for something",
    steps: ["Open example.com", "Search for the term"],
    input: { label: "the search term", example: "kit`tens" }
  }));
  assert.deepEqual(posted, [...STARTED, [
    "I've saved your recording as a skill: [Search for something](skill:77)",
    "",
    "Here's what I learned:",
    "",
    "1. Open example.com",
    "2. Search for the term",
    "",
    "Next time I'll ask you for the search term (this time it was `kittens`). I'll use quicker ways where it's safe and my " +
      "browser when I need it. I've deleted the recording now that I've learned from it.",
    "",
    "Want me to try it now? Just tell me the search term."
  ].join("\n")]);
});

test("a learned skill whose input has no example says only what it'll ask for", async () => {
  const { posted } = await learnWith(async () => ({ name: "Search", steps: ["Search for the term"], input: { label: "the search term" } }));
  assert.equal(posted.at(-1).split("\n").at(-3),
    "Next time I'll ask you for the search term. I'll use quicker ways where it's safe and my browser when I need it. " +
    "I've deleted the recording now that I've learned from it.");
});
