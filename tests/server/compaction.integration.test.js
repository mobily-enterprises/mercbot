import assert from "node:assert/strict";
import test from "node:test";
import { estimateTokens } from "@jskit-ai/agent/server";
import { HISTORY_CUT_TOKENS, toModelHistory } from "../../packages/bots/src/server/botAgent.js";
import { HISTORY_LIMITS as LIMITS } from "../../packages/bots/src/server/botHistory.js";
import { seedChat, seedMessage, seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { summaryModel } from "../support/summaryModel.mjs";

// Compacting chats in the background (owner, 2026-10-30; one summary per chat, D-112): past a size, a chat is queued;
// one server summarises all but its latest turns, folding in the previous summary; replies read the summary plus every
// message after it word for word, transcripts included; messages that arrive while it runs stay as they are; failures
// wait and try again. A chat's only bot reads it alone, so its tool calls are kept; with several bots, each one's words
// are under its name and no bot's tool calls are in it (R5). Every size is Mercbot's own (HISTORY_LIMITS, D-275): a few
// long messages, written straight to the database, take a chat past them.

/**
 * A message's words of `tokens` tokens (four characters each, as the summaries count them), after `label`: a few such
 * messages are a chat past the summaries' real sizes.
 */
const long = (label, tokens) => `${label} ${"More detail. ".repeat(Math.ceil((tokens * 4) / 13))}`;
// Two of these are past compactAt (80,000), and still within summariseNowAt (100,000); each is past keepTokens (40,000),
// so a summary keeps only the turns after them word for word.
const HALF_PAST = LIMITS.compactAt / 2 + 5000;
// Pat's first message, which a summary takes in; it is kept trimmed, as every message is.
const ADA = "My name is Ada and my budget is 4,200 euros. " + "Some detail. ".repeat(20);

/** Pat's home, with Pat's bots of `names` and a chat of Pat and them. */
async function chatOf(kit, names) {
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const bots = await botsOf(kit, homeId, pat, names);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat], bots });
  return { homeId, pat, bots, chat };
}

/**
 * Pat's chat with Memo, whose replies ("Answer n", each with a tool call) and summaries ("SUMMARY n") are kept in `seen`
 * and `summaries`, and the summaries' model requests in `model.sent`; `summarizer` may be replaced. `say` sends Pat's
 * message and waits for its reply and the check it starts in the background for whether the chat now needs a summary;
 * `sayAtLength` writes two long messages of Pat's, together past compactAt; `queued` is the chat's row in the summary
 * queue.
 */
async function memoChat(context) {
  const seen = [];
  const summaries = [];
  /** Keeps what it was asked to summarise and answers SUMMARY <n>, n counting the summaries made. */
  const numbered = async ({ previous, text }) => {
    summaries.push({ previous, text });
    return `SUMMARY ${summaries.length}`;
  };
  const stand = { summarizer: numbered };
  const model = summaryModel((input) => stand.summarizer(input));
  const kit = await startChatTurns(context, {
    model,
    reply: async (_bot, timeline, _tools, _state, _prompt, options = {}) => {
      seen.push({ timeline, summary: options.summary });
      const n = seen.length;
      return {
        text: `Answer ${n}`,
        transcript: [
          { role: "assistant", content: [{ type: "tool-call", toolCallId: `c${n}`, toolName: "lookUp", input: { q: `question ${n}` } }] },
          { role: "tool", content: [{ type: "tool-result", toolCallId: `c${n}`, toolName: "lookUp", output: { type: "text", value: `found ${n}` } }] },
          { role: "assistant", content: [{ type: "text", text: `Answer ${n}` }] }
        ]
      };
    }
  });
  const { knex } = kit;
  const { homeId, pat, chat } = await chatOf(kit, ["Memo"]);
  const say = async (text) => {
    const sent = await kit.turns.chat.sendMessage(chat, { text }, kit.as(pat, homeId));
    await kit.turns.chat.reply(chat, { afterMessageId: sent.messages[0].id }, undefined, kit.as(pat, homeId));
    await kit.drain(5000);
  };
  const queued = () => knex("agent_summary_queue").where({ conversation_id: chat }).first();
  const sayAtLength = async (first, second) => {
    await seedMessage(knex, { homeId, chatId: chat, userId: pat, body: { text: long(first, HALF_PAST) } });
    await seedMessage(knex, { homeId, chatId: chat, userId: pat, body: { text: long(second, HALF_PAST) } });
  };
  /** Pat's first message, then the chat grown past compactAt and queued: what the first summary takes. */
  const grown = async () => {
    await say(ADA);
    await sayAtLength("Message 2.", "Message 3.");
    await say("Message 4.");
  };
  return { kit, knex, homeId, pat, chat, seen, summaries, numbered, stand, say, queued, sayAtLength, grown, model };
}

/** The database's clock now. */
const databaseNow = async (knex) => (await knex.raw("select now() as now")).rows[0].now;

test("a chat is queued for a summary once it grows past its size, and not before; until then replies read it all", async (context) => {
  const { seen, say, queued, sayAtLength } = await memoChat(context);
  await say(ADA);
  assert.equal(await queued(), undefined);
  await sayAtLength("Message 2.", "Message 3.");
  await say("Message 4.");
  assert.equal((await queued())?.attempts, 0, "queued once the chat grew past the limit, not tried yet");
  assert.equal(seen.at(-1).summary, "", "no summary yet");
  const { timeline } = seen.at(-1);
  assert.deepEqual(timeline.map((message) => message.body.text), [ADA.trim(), "Answer 1", long("Message 2.", HALF_PAST), long("Message 3.", HALF_PAST), "Message 4."]);
  assert.deepEqual(timeline.map((message) => Array.isArray(message.body.transcript)), [false, true, false, false, false], "a reply is read with its transcript");
});

test("a chat's summary asks the model as Mercbot's memory of the chat, for at most HISTORY_LIMITS' summary length", async (context) => {
  const { kit, model, grown } = await memoChat(context);
  await grown();
  await kit.turns.compaction.runOne();
  assert.equal(model.sent.length, 1);
  const [{ system, content, maxOutputTokens }] = model.sent;
  assert.equal(system.split("\n")[0], "You keep the memory of a long conversation between a person and their assistant bot in Mercbot. " +
    "The bot will no longer see the messages you summarise, only your summary and the newest messages, so anything you leave out is forgotten.");
  assert.equal(maxOutputTokens, LIMITS.summaryTokens);
  assert.equal(maxOutputTokens, 8000);
  assert.match(content, /^The messages to fold in, oldest first:\n<<messages>>\nPat: My name is Ada and my budget is 4,200 euros\./u);
  assert.match(content, /\n<<end messages>>\n\nWrite the summary of these messages\.$/u, "a first summary: nothing to fold in");
});

test("two servers trying a queued chat at once: one summarises it, the other finds nothing to claim", async (context) => {
  const { kit, knex, chat, summaries, numbered, stand, queued, grown } = await memoChat(context);
  await grown();
  let release;
  let claimed;
  const gate = new Promise((resolve) => (release = resolve));
  const summarising = new Promise((resolve) => (claimed = resolve));
  stand.summarizer = async (input) => {
    claimed();
    await gate;
    return numbered(input);
  };
  const first = kit.turns.compaction.runOne();
  await Promise.race([summarising, first]); // a run that never summarises fails below instead of waiting
  assert.equal(await kit.turns.compaction.runOne(), false, "the other server finds nothing to claim");
  release();
  await first;
  assert.equal(summaries.length, 1);
  assert.equal((await knex("agent_summaries").where({ conversation_id: chat })).length, 1);
  assert.match(summaries[0].text, /^Pat: My name is Ada and my budget is 4,200 euros\./mu, "each person under their name");
  assert.match(summaries[0].text, /Bot used lookUp\(\{"q":"question 1"\}\)/u, "the chat's only bot reads it alone: the summariser reads what it did");
  assert.equal(await queued(), undefined, "done, and nothing more queued while the rest is small");
});

test("a message arriving while a summary is written isn't in it: the next reply reads it word for word after the summary", async (context) => {
  const { kit, seen, summaries, numbered, stand, say, grown } = await memoChat(context);
  await grown();
  let release;
  let claimed;
  const gate = new Promise((resolve) => (release = resolve));
  const summarising = new Promise((resolve) => (claimed = resolve));
  stand.summarizer = async (input) => {
    claimed();
    await gate;
    return numbered(input);
  };
  const first = kit.turns.compaction.runOne();
  await Promise.race([summarising, first]);
  await say("Arrived during the summary.");
  release();
  await first;
  assert.ok(!summaries[0].text.includes("Arrived during the summary."));
  await say("What is my budget?");
  assert.deepEqual(seen.at(-1).timeline.map((message) => message.body.text),
    ["Message 4.", "Answer 2", "Arrived during the summary.", "Answer 3", "What is my budget?"]);
});

test("the next reply reads the summary and only the messages after it, starting at a turn", async (context) => {
  const { kit, seen, say, grown } = await memoChat(context);
  await grown();
  await kit.turns.compaction.runOne();
  await say("What is my budget?");
  const last = seen.at(-1);
  assert.equal(last.summary, "SUMMARY 1");
  // Each of the long messages is past keepTokens, so only the turns after them stay word for word.
  assert.deepEqual(last.timeline.map((message) => message.body.text), ["Message 4.", "Answer 2", "What is my budget?"], "summarised messages aren't read again");
  assert.equal(last.timeline[0].role, "user", "it starts at a turn");
});

test("a failed summary waits a minute before it's tried again, and twice as long after a second failure", async (context) => {
  const { kit, knex, chat, stand, queued, grown } = await memoChat(context);
  await grown();
  // The moments the summary failed, by the database's clock, which times the queue's waits.
  const failedAt = [];
  stand.summarizer = async () => {
    failedAt.push(new Date(await databaseNow(knex)).getTime());
    throw new Error("model unavailable");
  };
  /** The queue's row after a failed run, and whether its next try is `minutes` after the failure, by the database's clock. */
  const failure = async (minutes) => {
    await kit.turns.compaction.runOne();
    const doneAt = new Date(await databaseNow(knex)).getTime();
    const row = await queued();
    const next = new Date(row.run_after).getTime() - minutes * 60000;
    return { row, waited: next >= failedAt.at(-1) && next <= doneAt };
  };

  const first = await failure(1);
  assert.deepEqual([first.row.attempts, first.row.last_error, first.waited], [1, "model unavailable", true], "a minute after the failure");
  assert.equal(await kit.turns.compaction.runOne(), false, "not before its time");

  // Its minute passed: the queue waits on the database's clock, which the test can't move, so its row is moved instead.
  await knex("agent_summary_queue").where({ conversation_id: chat }).update({ run_after: knex.fn.now() });
  const second = await failure(2);
  assert.deepEqual([second.row.attempts, second.waited], [2, true], "two minutes after the second failure");
  assert.equal(failedAt.length, 2);
});

test("the next summary folds in the previous one, and reads only what came after it", async (context) => {
  const { kit, seen, summaries, say, sayAtLength, queued, grown } = await memoChat(context);
  await grown();
  await kit.turns.compaction.runOne();
  await sayAtLength("Later 0.", "Later 1.");
  await say("Later 2.");
  assert.equal((await queued())?.attempts, 0, "queued again");
  await kit.turns.compaction.runOne();
  assert.equal(summaries.at(-1).previous, "SUMMARY 1");
  assert.ok(!summaries.at(-1).text.includes("My name is Ada"), "only what came after the previous summary");
  await say("And now?");
  assert.equal(seen.at(-1).summary, "SUMMARY 2");
});

test("a summarised chat's page still shows the whole conversation", async (context) => {
  const { kit, homeId, pat, chat, grown } = await memoChat(context);
  await grown();
  await kit.turns.compaction.runOne();
  const { messages: all } = await kit.turns.chat.messages(chat, {}, kit.as(pat, homeId));
  assert.deepEqual(all.map((message) => message.body?.text), [ADA.trim(), "Answer 1", long("Message 2.", HALF_PAST), long("Message 3.", HALF_PAST), "Message 4.", "Answer 2"]);
});

test("a chat with several bots is summarised with who said what, and none of their tool calls", async (context) => {
  const captured = [];
  const kit = await startChatTurns(context, {
    model: summaryModel(({ text }) => {
      captured.push(text);
      return "GROUP SUMMARY";
    }),
    reply: async () => ({ text: "ok", transcript: [] })
  });
  const { homeId, pat, bots: [ana, ben], chat } = await chatOf(kit, ["Ana", "Ben"]);
  const looked = [
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "c1", toolName: "searchMail", input: { q: "venues" } }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "searchMail", output: { type: "text", value: "Kim's mail" } }] }
  ];
  // The first step's details are a chat's first summary's least (minTokens): too little, and nothing is summarised.
  const details = "\n" + "The venue, the date and the guests. ".repeat(Math.ceil((LIMITS.minTokens * 4) / 36));
  for (let index = 0; index < 3; index += 1) {
    await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: `Plan step ${index}?${index ? "" : details}` } });
    await seedMessage(kit.knex, { homeId, chatId: chat, botId: ana, body: { text: `Ana's idea ${index}`, transcript: [...looked, { role: "assistant", content: [{ type: "text", text: `Ana's idea ${index}` }] }] } });
    await seedMessage(kit.knex, { homeId, chatId: chat, botId: ben, body: { text: `Ben's idea ${index}` } });
  }
  await kit.turns.compaction.compact(chat);
  assert.match(captured[0], /^Ana \(bot\): Ana's idea 0$/mu, "each bot by name");
  assert.match(captured[0], /^Ben \(bot\): Ben's idea 0$/mu);
  assert.match(captured[0], /^Pat: Plan step 0\?$/mu, "and each person");
  assert.doesNotMatch(captured[0], /searchMail|Kim's mail/u, "Ben reads this summary too: Ana's tool calls and results aren't in it");
  assert.equal((await kit.knex("agent_summaries").where({ conversation_id: chat }).first()).summary, "GROUP SUMMARY");
});

test("a reply summarises first, rather than dropping messages unseen, when summarising fell behind", async (context) => {
  const summaries = [];
  const seen = [];
  const kit = await startChatTurns(context, {
    model: summaryModel(({ text }) => {
      summaries.push(text);
      return `SUMMARY: ${/Lucia's birthday is 14 March/u.test(text) ? "Lucia's birthday is 14 March." : "nothing"}`;
    }),
    reply: async (_bot, timeline, _tools, _state, _prompt, options = {}) => {
      seen.push({ timeline, summary: options.summary });
      return { text: "14 March.", transcript: [] };
    }
  });
  const { homeId, pat, bots: [catchup], chat } = await chatOf(kit, ["Catchup"]);
  // A long chat no background summary has caught up with (none queued, none run): three days' turns, together past
  // the most a reply reads (HISTORY_CUT_TOKENS), so without a summary its first day, Lucia's birthday, would be dropped.
  const day = Math.ceil(HISTORY_CUT_TOKENS / 3) + 5000;
  for (let n = 0; n < 3; n += 1) {
    await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: long(`Day ${n}.${n === 0 ? " My sister Lucia's birthday is 14 March." : ""}`, day) } });
    await seedMessage(kit.knex, { homeId, chatId: chat, botId: catchup, body: { text: "Noted." } });
  }
  const sent = await kit.turns.chat.sendMessage(chat, { text: "When is Lucia's birthday?", clientId: `c-${Date.now()}` }, kit.as(pat, homeId));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages[0].id }, undefined, kit.as(pat, homeId));
  await kit.drain(10000);
  assert.equal(summaries.length, 1, "it summarised once, before the reply");
  // Each day is past keepTokens (40,000), so all three are summarised and only the question is kept word for word.
  assert.deepEqual(["Day 0.", "Day 1.", "Day 2."].map((label) => summaries[0].includes(`Pat: ${label}`)), [true, true, true]);
  assert.match(seen[0].summary, /Lucia's birthday is 14 March/u, "and the reply read the summary, so the oldest fact isn't lost");
  assert.deepEqual(seen[0].timeline.map((message) => message.id), [String(sent.messages[0].id)],
    "while reading word for word only what came after it: the question");
  assert.equal(seen[0].timeline.at(-1).body.text, "When is Lucia's birthday?");
});

// The owner's sizes (D-275): a chat is summarised past 80,000 tokens, keeping at most 64 turns within 40,000 word for
// word, and a reply summarises first past 100,000.
const KEEP_TOKENS = 40000;

/**
 * Pat's chat with Memo, `turns` seeded turns of Pat's "Turn N." and Memo's "Noted N.", each about `tokens` tokens; the
 * stand-ins keep what each reply and summary read.
 */
async function seededChat(context, turns, tokens) {
  const seen = [];
  const summaries = [];
  const kit = await startChatTurns(context, {
    model: summaryModel(({ previous, text }) => {
      summaries.push({ previous, text });
      return `SUMMARY ${summaries.length}`;
    }),
    reply: async (_bot, timeline, _tools, _state, _prompt, options = {}) => {
      seen.push({ timeline, summary: options.summary });
      return { text: "Noted.", transcript: [{ role: "assistant", content: "Noted." }] };
    }
  });
  const { homeId, pat, bots: [memo], chat } = await chatOf(kit, ["Memo"]);
  const rows = Array.from({ length: turns }, (_, index) => [
    { userId: pat, body: { text: long(`Turn ${index + 1}.`, tokens - 10) } },
    { botId: memo, body: { text: `Noted ${index + 1}.` } }
  ]).flat();
  for (let start = 0; start < rows.length; start += 200) await seedMessages(kit.knex, { homeId, chatId: chat, rows: rows.slice(start, start + 200) });
  const say = async (text) => {
    const sent = await kit.turns.chat.sendMessage(chat, { text }, kit.as(pat, homeId));
    await kit.turns.chat.reply(chat, { afterMessageId: sent.messages[0].id }, undefined, kit.as(pat, homeId));
    await kit.drain(5000);
  };
  return { kit, chat, memo, seen, summaries, say };
}

/** The first of Pat's seeded turns a reply reads word for word, by its number. */
const firstTurnRead = (timeline) => Number(/^Turn (\d+)\./u.exec(timeline[0]?.body.text || "")?.[1]);

test("a chat past 80,000 tokens is summarised, keeping its latest turns within 40,000 word for word", async (context) => {
  // 36 turns of 2,600 tokens: 93,600, past 80,000 and short of 100,000, so a reply doesn't wait for it.
  const { kit, chat, memo, seen, summaries, say } = await seededChat(context, 36, 2600);
  await say("One more.");
  assert.equal(seen[0].summary, "", "the reply read the whole chat");
  assert.equal(firstTurnRead(seen[0].timeline), 1);
  assert.equal((await kit.knex("agent_summary_queue").where({ conversation_id: chat }).first())?.attempts, 0, "queued past 80,000");
  await kit.turns.compaction.runOne();
  // 15 turns of 2,600 and the last, 39,000 and a little, are within 40,000; 16 would not be.
  assert.equal(summaries.length, 1);
  assert.ok(summaries[0].text.includes("Turn 21.") && !summaries[0].text.includes("Turn 22."), "turns 1 to 21 summarised");
  await say("And now?");
  const next = seen.at(-1);
  assert.equal(next.summary, "SUMMARY 1");
  assert.equal(firstTurnRead(next.timeline), 22, "the next reply reads turns 22 to 36 word for word");
  assert.equal(next.timeline.length, 15 * 2 + 3, "with the last turn and the new question");
  assert.ok(estimateTokens(toModelHistory(next.timeline.slice(0, -1), { botId: memo })) <= KEEP_TOKENS, "what it kept word for word is within 40,000");
});

test("a summary keeps at most 64 turns word for word, however small", async (context) => {
  // 150 turns of 600 tokens: 90,000, past 80,000; 64 of them are 38,400, within 40,000.
  const { kit, seen, summaries, say } = await seededChat(context, 150, 600);
  await say("One more.");
  await kit.turns.compaction.runOne();
  assert.equal(summaries.length, 1);
  await say("And now?");
  // The last 63 seeded turns and "One more.": 64.
  assert.equal(firstTurnRead(seen.at(-1).timeline), 88);
  assert.equal(seen.at(-1).timeline.filter((message) => message.role === "user").length, 64 + 1, "64 turns and the new question");
});

test("the summariser reads a reply's steps without the state note they were written after", async (context) => {
  const captured = [];
  const kit = await startChatTurns(context, {
    model: summaryModel(({ text }) => {
      captured.push(text);
      return "SUMMARY";
    }),
    reply: async () => ({ text: "ok", transcript: [] })
  });
  const { homeId, pat, bots: [memo], chat } = await chatOf(kit, ["Memo"]);
  const state = "Current state, from the system. It is the truth; earlier messages may be out of date:\n- Their time zone: Europe/London. It's now Monday 7 December 2026, 09:00 there.\n- Waiting for their approval: nothing.";
  const steps = (n) => [
    { role: "user", content: state },
    { role: "assistant", content: [{ type: "reasoning", text: "Thinking." }, { type: "tool-call", toolCallId: `c${n}`, toolName: "lookUp", input: { q: `venue ${n}` }, inputJson: `{"q":"venue ${n}"}` }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: `c${n}`, toolName: "lookUp", output: { type: "text", value: `found ${n}` } }] },
    { role: "assistant", content: [{ type: "text", text: `Booked venue ${n}.` }] }
  ];
  const details = "\n" + "The venue, the date and the guests. ".repeat(Math.ceil((3000 * 4) / 36));
  for (let n = 0; n < 3; n += 1) {
    await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: `Book venue ${n}.${n ? "" : details}` } });
    await seedMessage(kit.knex, { homeId, chatId: chat, botId: memo, body: { text: `Booked venue ${n}.`, transcript: steps(n) } });
  }
  await kit.turns.compaction.compact(chat);
  assert.equal(captured.length, 1);
  // The first turn is summarised (the latest stay word for word): Pat's words, then the bot's steps, without the note.
  assert.equal(captured[0], `Pat: Book venue 0.${details}\nBot used lookUp({"q":"venue 0"})\nResult of lookUp: found 0\nBot: Booked venue 0.`);
});
