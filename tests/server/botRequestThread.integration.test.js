import assert from "node:assert/strict";
import test from "node:test";
import { askingChat, lastText, requestOf, settle } from "../support/botRequestChats.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// What each hand-off between bots ended with (D-46, O22), kept on its request: an ask keeps the answer the asked bot
// sent back (answer_request), a pass (message_bot) the reply the asked bot wrote in the asking chat; a pass whose turn
// ends on an approval card waits for the person, and their yes gives it one more turn. Against the disposable test
// database, with scripted replies in place of the model (tests/support/botRequestChats.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const PASS_REPLY = "Asker passed this on: the market opens at nine, Monday to Saturday. ".repeat(80);

test("a pass keeps the reply the asked bot posted in the chat, clipped to 4,000 characters", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.messageBot.execute({ bot: f.name("Builder"), task: "Tell Pat when the market opens." });
        return { text: "I've passed it to the Builder.", transcript: [] };
      }
      return { text: PASS_REPLY, transcript: [] };
    }
  });
  await f.ask("Have the Builder tell me when the market opens");
  await settle(f);

  const request = await requestOf(f);
  assert.equal(request.kind, "pass");
  assert.equal(request.status, "done");
  assert.equal(await lastText(f, f.bots.Builder), PASS_REPLY, "the reply, whole, is in the chat");
  assert.equal(request.answer, PASS_REPLY.slice(0, 4000));
});

test("an ask keeps the answer answer_request gave, not the line the asked bot posted", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "When does the market open?" });
        return { text: prompt ? "It opens at nine." : "I've asked the Builder.", transcript: [] };
      }
      await tools.answerRequest.execute({ answer: "It opens at 9, Monday to Saturday." });
      return { text: "Sent it back.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder when the market opens");
  await settle(f);

  const request = await requestOf(f);
  assert.deepEqual([request.kind, request.status, request.answer], ["ask", "done", "It opens at 9, Monday to Saturday."]);
});

test("a pass whose turn ends on an approval card waits for the person, and their yes gives it one more turn before it is done", async (context) => {
  let builderTurns = 0;
  // The Builder is seated in the room, leading it, once passed the task (only a chat's leader sets up routines there,
  // D-197), before its step can be claimed.
  let seating = Promise.resolve();
  const f = await askingChat(context, ["Asker", "Builder"], {
    together: true,
    approvals: { decide: async () => "ask" },
    records: (given) => ({
      ...given,
      work: { ...given.work, claimRequest: async (...args) => { await seating; return given.work.claimRequest(...args); } }
    }),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (prompt) return { text: "OK.", transcript: [] };
        let seated = null;
        seating = new Promise((resolve) => (seated = resolve));
        try {
          const passed = await tools.messageBot.execute({ bot: f.name("Builder"), task: "Set up a daily 9am check of the plants." });
          assert.equal(passed.status, "passed on");
          const [seat] = await f.knex("chat_bots")
            .insert({ conversation_id: f.chat, workspace_id: f.homeId, bot_id: f.bots.Builder.id, position: f.seats.length })
            .returning("id");
          f.seats.push(String(seat.id));
          await f.knex("conversations").where({ id: f.chat }).update({ lead_chat_bot_id: String(seat.id) });
        } finally {
          seated();
        }
        return { text: "I've passed it to the Builder.", transcript: [] };
      }
      builderTurns += 1;
      if (builderTurns === 1) {
        await tools.createRoutine.execute({ name: "Plant check", schedule: "Every day at 9:00 (UTC)", timezone: "UTC", instructions: "Check the plants.", cron: "0 9 * * *", acknowledgement: "Setting it up" });
        return { text: "The plant check is waiting for your OK.", transcript: [] };
      }
      return { text: "The daily plant check is set up for 9am.", transcript: [] };
    }
  });
  await f.ask("Have the Builder set up a daily plant check");
  await settle(f);

  let request = await requestOf(f);
  assert.deepEqual([request.kind, request.status, request.next_step], ["pass", "waiting_approval", null]);
  assert.equal(builderTurns, 1);
  const approval = await f.knex("messages").where({ conversation_id: f.chat, kind: "choice", author_bot_id: f.bots.Builder.id }).orderBy("id", "desc").first();
  assert.equal(approval.body.requestId, String(request.id));
  await f.turns.chat.answerChoice(f.chat, String(approval.id), [approval.body.options[0]], f.as);
  await settle(f);

  request = await requestOf(f, { id: request.id });
  assert.deepEqual([request.status, request.next_step, request.answer], ["done", null, "The daily plant check is set up for 9am."]);
  assert.equal(builderTurns, 2, "exactly one more turn after the person's yes");
});

// The thread a new hand-off carries (O22, amending D-112's brief-only rule for the asked bot's own hand-offs from the
// same chat): the earlier hand-offs from this chat to the same bot that are done, newest first, each with its brief and
// what it ended with, before the brief. Nothing of another chat's hand-offs ever enters it (D-113).
const THREAD_HEAD = "Your earlier work from this chat, newest first:";
/** The thread paragraph of the asked bot's prompt, or "" when it carries none. */
const threadOf = (prompt) => (prompt.startsWith(THREAD_HEAD) ? prompt.slice(0, prompt.indexOf("\n\n(")) : "");
const threadLine = (kind, brief, answer) => `- You were asked (${kind}): "${brief}". You ended with: "${answer}"`;

/**
 * Pat's direct chat with the Asker, which asks the Builder `brief` on each `handOff(brief, answer)`, the Builder answering
 * `answer` with answer_request; `prompts` holds each Builder turn's prompt, in order.
 */
async function handOffs(context) {
  const prompts = [];
  const next = { brief: "", answer: "" };
  const f = await askingChat(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: next.brief });
        return { text: prompt ? "Done." : "I've asked the Builder.", transcript: [] };
      }
      prompts.push(prompt);
      await tools.answerRequest.execute({ answer: next.answer });
      return { text: "Sent it back.", transcript: [] };
    }
  });
  /** The Asker hands `brief` to the Builder in `chat` (the asking chat by default), and the Builder answers `answer`. */
  async function handOff(brief, answer, chat = f.chat) {
    Object.assign(next, { brief, answer });
    const sent = await f.turns.chat.sendMessage(chat, { text: "Ask the Builder", clientId: `t-${Date.now()}-${Math.random()}` }, f.as);
    await f.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, f.as);
    await settle({ ...f, chat });
  }
  /** Earlier hand-offs from the asking chat to `toBot` (the Builder by default), oldest first, as rows. */
  async function earlier(rows, toBot = f.bots.Builder) {
    await f.knex("bot_requests").insert(rows.map(({ kind = "ask", brief, answer = null, status = "done" }) => ({
      workspace_id: f.homeId,
      user_id: f.pat,
      kind,
      conversation_id: f.chat,
      from_chat_bot_id: f.seats[0],
      to_bot_id: toBot.id,
      brief,
      answer,
      status
    })));
  }
  return { ...f, prompts, handOff, earlier };
}

test("a second hand-off from a chat to the same bot carries the first's brief and answer in the asked bot's prompt", async (context) => {
  const f = await handOffs(context);
  await f.handOff("When does the market open?", "It opens at 9, Monday to Saturday.");
  await f.handOff("And when does it close?", "It closes at 5.");

  assert.equal(f.prompts.length, 2);
  assert.equal(threadOf(f.prompts[0]), "", "the first hand-off has no thread");
  assert.ok(f.prompts[0].startsWith("(A request from"), "the first prompt is the brief alone");
  assert.equal(threadOf(f.prompts[1]), `${THREAD_HEAD}\n${threadLine("ask", "When does the market open?", "It opens at 9, Monday to Saturday.")}`);
  assert.ok(f.prompts[1].includes(`\n\n(A request from your fellow bot ${f.name("Asker")}, working for Pat: "And when does it close?".`), "the brief follows it");
  assert.ok(f.prompts[1].includes("You don't see the chat it came from: work from this brief."), "the rest of the prompt is unchanged");
});

test("a hand-off from another chat to the same bot carries nothing of this chat's hand-offs, nor this chat's of it", async (context) => {
  const f = await handOffs(context);
  const { id: other } = await seedChat(f.knex, { homeId: f.homeId, kind: "private", people: [f.pat], bots: [f.bots.Asker.id] });
  await f.handOff("CANARY-first: when does the market open?", "CANARY-first-answer: at 9.");
  await f.handOff("CANARY-other: what's the weather?", "CANARY-other-answer: sunny.", other);
  await f.handOff("When does it close?", "At 5.");

  assert.equal(f.prompts.length, 3);
  assert.equal(threadOf(f.prompts[1]), "", "the other chat's hand-off carries no thread");
  assert.deepEqual(f.prompts[1].match(/CANARY-[a-z-]+/gu), ["CANARY-other"], "only its own brief");
  assert.equal(threadOf(f.prompts[2]), `${THREAD_HEAD}\n${threadLine("ask", "CANARY-first: when does the market open?", "CANARY-first-answer: at 9.")}`);
});

test("a hand-off's thread holds at most the 5 newest earlier hand-offs, newest first", async (context) => {
  const f = await handOffs(context);
  await f.earlier([1, 2, 3, 4, 5, 6, 7].map((n) => ({ kind: n % 2 ? "ask" : "pass", brief: `Job ${n}`, answer: `Result ${n}` })));
  await f.handOff("Job 8", "Result 8");

  assert.equal(threadOf(f.prompts[0]), [THREAD_HEAD, ...[7, 6, 5, 4, 3].map((n) => threadLine(n % 2 ? "ask" : "pass", `Job ${n}`, `Result ${n}`))].join("\n"));
});

test("a hand-off's thread clips each brief to 1,200 characters and answer to 1,500, and drops the oldest past 8,000 characters", async (context) => {
  const f = await handOffs(context);
  const brief = (n) => `Job ${n}: ${"b".repeat(2000)}`;
  const answer = (n) => `Result ${n}: ${"a".repeat(2000)}`;
  await f.earlier([1, 2, 3, 4, 5].map((n) => ({ brief: brief(n), answer: answer(n) })));
  await f.handOff("Job 6", "Result 6");

  // Each clipped line is 2,746 characters: two fit below the heading's 47, a third would pass 8,000.
  assert.equal(threadOf(f.prompts[0]), [THREAD_HEAD, ...[5, 4].map((n) => threadLine("ask", brief(n).slice(0, 1200), answer(n).slice(0, 1500)))].join("\n"));
});

test("only hand-offs that are done join the thread, and only those to the same bot", async (context) => {
  const f = await handOffs(context);
  await f.earlier([
    { brief: "Job done", answer: "Result done" },
    { brief: "Job failed", answer: "Result failed", status: "failed" },
    { brief: "Job cancelled", answer: "Result cancelled", status: "cancelled" }
  ]);
  await f.earlier([{ brief: "Job for another bot", answer: "Result for another bot" }], f.bots.Asker);
  await f.handOff("Job new", "Result new");

  assert.equal(threadOf(f.prompts[0]), `${THREAD_HEAD}\n${threadLine("ask", "Job done", "Result done")}`);
});

// A bot brought into a chat where it worked on hand-offs (O22): while it is a member, its turns' state note ends with its
// thread from that chat, its done hand-offs from there as threadText gives them, and nothing of another chat's.
test("a bot seated in a chat carries its hand-off thread from that chat in its turns, and nothing from another chat", async (context) => {
  const states = [];
  const f = await askingChat(context, ["Asker", "Builder"], {
    together: true,
    reply: async (current, _history, _tools, state) => {
      if (String(current.id) === String(f.bots.Builder.id)) states.push(state);
      return { text: "Hello.", transcript: [] };
    }
  });
  const { id: other, chatBotIds } = await seedChat(f.knex, { homeId: f.homeId, people: [f.pat], bots: [f.bots.Asker.id] });
  const handedOff = (chat, from, brief, answer, kind = "pass") =>
    f.knex("bot_requests").insert({ workspace_id: f.homeId, user_id: f.pat, kind, conversation_id: chat, from_chat_bot_id: from, to_bot_id: f.bots.Builder.id, brief, answer, status: "done" });
  await handedOff(f.chat, f.seats[0], "CANARY-first: plan the week's meals.", "CANARY-first-answer: here's the plan.");
  await handedOff(other, chatBotIds.get(String(f.bots.Asker.id)), "CANARY-other: what's the weather?", "CANARY-other-answer: sunny.");
  await handedOff(f.chat, f.seats[0], "CANARY-second: when does the market open?", "CANARY-second-answer: at 9.", "ask");
  await f.chats.addBot(f.chat, f.bots.Builder.id, memberOptions({ userId: f.pat, homeId: f.homeId, role: "owner" }));

  const sent = await f.turns.chat.sendMessage(f.chat, { text: `<@bot:${f.bots.Builder.id}> Where are we?`, clientId: `s-${Date.now()}` }, f.as);
  await f.turns.chat.reply(f.chat, { afterMessageId: sent.messages.at(-1).id }, undefined, f.as);
  await f.drain();

  assert.equal(states.length, 1);
  const thread = [
    "Your hand-off work in this chat before you joined:",
    threadLine("ask", "CANARY-second: when does the market open?", "CANARY-second-answer: at 9."),
    threadLine("pass", "CANARY-first: plan the week's meals.", "CANARY-first-answer: here's the plan.")
  ].join("\n");
  assert.ok(states[0].endsWith(`\n${thread}`), "its thread from this chat, newest first, last in its state note");
  assert.deepEqual(states[0].match(/CANARY-[a-z-]+/gu), ["CANARY-second", "CANARY-second-answer", "CANARY-first", "CANARY-first-answer"], "nothing of the other chat's");
});
