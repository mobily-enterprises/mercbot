import assert from "node:assert/strict";
import test from "node:test";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { REQUEST_LIMITS } from "../../packages/bots/src/server/botRequests.js";
import { RunTakenOver } from "../../packages/bots/src/server/runLease.js";
import { botsOf, homeOfPeople, sharedNotices, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { seedChat } from "../support/chatFixtures.mjs";

// Bots asking bots (D-46, O22), against the disposable test database, with scripted replies in place of the model: a
// request goes to the other bot, which works on the brief alone, its answer comes back, questions go back and forth,
// the person approves anything a bot asked for, and the limits hold. What the asked bot posts and its cards are in the
// asking chat, where the request's one card shows it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");


/**
 * Pat's home with Pat's bots of `names` (`${name} ${tag}`), and the turns, whose model is `options.reply`. The asking
 * chat is Pat's direct chat with the first bot, or, with `together`, a room of Pat and the first bot, where Pat names
 * it. A bot in the chat is mentioned, never asked (D-124), so in the room each bot asked with `askBot` takes a seat
 * there once asked, as an asked bot joins to use its computer: then it can pass the job on.
 */
async function setup(context, names, { together = false, ...options }) {
  const kit = await startChatTurns(context, options);
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const tag = Date.now().toString(36);
  const ids = await botsOf(kit, homeId, pat, names.map((key) => `${key} ${tag}`));
  const bots = Object.fromEntries(names.map((key, index) => [key, { id: ids[index] }]));
  const { id: chat, chatBotIds } = together
    ? await seedChat(kit.knex, { homeId, people: [pat], bots: ids.slice(0, 1) })
    : await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: ids[0] } });
  const seats = [...chatBotIds.values()];
  /** Pat says `text` to the first bot in the asking chat, and it answers. */
  async function ask(text) {
    const options = kit.as(pat, homeId);
    const sent = await kit.turns.chat.sendMessage(chat, { text: together ? `<@bot:${ids[0]}> ${text}` : text, clientId: `r-${Date.now()}-${Math.random()}` }, options);
    await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
  }
  /** A turn's ask_bot of the bot `key`; in the room, the bot asked then takes its seat there (added to `seats`). */
  async function askBot(tools, key, brief) {
    const result = await tools.askBot.execute({ bot: `${key} ${tag}`, brief });
    if (together && result.status === "asked") {
      const [seat] = await kit.knex("chat_bots")
        .insert({ conversation_id: chat, workspace_id: homeId, bot_id: bots[key].id, position: seats.length })
        .returning("id");
      seats.push(String(seat.id));
    }
    return result;
  }
  return { ...kit, homeId, pat, bots, chat, seats, ask, askBot, as: kit.as(pat, homeId), name: (key) => `${key} ${tag}` };
}

// Every due step runs until nothing is left to do. A step due later (a retry, the pause before the next turn, a lease
// running out), at its real length (REQUEST_LIMITS), comes due on the requests' clock, which the test moves: their times
// (run_after, lease_until and deadline_at, read against the database's now() by botRequests.js's claim) move back by
// the wait, with nothing running meanwhile, as if that time had passed; 2 minutes of it in all.
async function settle({ turns, drain, knex, chat }) {
  let moved = 0;
  for (let round = 0; round < 40; round += 1) {
    await drain(10000);
    await turns.requests.runDue();
    await drain(10000);
    const open = knex("bot_requests").where({ conversation_id: chat }).whereNotNull("next_step");
    const { pending, ms } = await open.clone().first(
      knex.raw("count(*)::int as pending"),
      knex.raw("ceil(greatest(0, extract(epoch from min(greatest(run_after, coalesce(lease_until, run_after))) - now()) * 1000))::int as ms")
    );
    if (!pending) return;
    if (moved + ms > 120_000) break;
    moved += ms;
    const back = knex.raw("make_interval(secs => ?)", [(ms + 1) / 1000]);
    await knex("bot_requests").where({ conversation_id: chat }).update({
      run_after: knex.raw("run_after - ?", [back]),
      lease_until: knex.raw("lease_until - ?", [back]),
      deadline_at: knex.raw("deadline_at - ?", [back])
    });
  }
  const stuck = await knex("bot_requests").where({ conversation_id: chat }).select("status", "next_step", "turns", "questions", "attempts", "last_error", "lease_until", "run_after");
  assert.fail(`requests didn't settle: ${JSON.stringify(stuck)}`);
}

/** What a bot last said in the asking chat. */
const lastText = async ({ knex, chat }, bot) =>
  (await knex("messages").where({ conversation_id: chat, kind: "text", role: "bot", author_bot_id: bot.id }).orderBy("id", "desc").first())?.body.text;
/** The first request's card in the asking chat: one card for it, there and nowhere else. */
const card = async ({ knex, chat }) => {
  const first = await knex("bot_requests").where({ conversation_id: chat }).orderBy("id").first();
  if (!first) return undefined;
  const cards = await knex("messages").where({ kind: "bot_request" }).whereRaw("body->>'requestId' = ?", [String(first.id)]);
  assert.ok(cards.length === 1 && String(cards[0].conversation_id) === chat, "one card, in the asking chat");
  return cards[0].body;
};
const requestOf = ({ knex, chat }, where = {}) => knex("bot_requests").where({ conversation_id: chat, ...where }).orderBy("id").first();

test("a bot asks another, waits, and carries on with its answer; the asking chat's card shows it", async (context) => {
  const prompts = [];
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, history, tools, _state, prompt) => {
      prompts.push([current.name, prompt, history]);
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (prompt.includes("finished what you asked")) return { text: `Done: I used it. ${prompt.match(/"([^"]+)"\. Carry/u)?.[1]}`, transcript: [] };
        // "...made the app" reads as a claim, so the reply check sends it back, with only its note as the prompt.
        if (prompt.includes("Check from Mercbot")) return { text: "Done: I used it. I made the app Plant Watering.", transcript: [] };
        const asked = await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make a small app to track plant watering, then tell me its name." });
        assert.equal(asked.status, "asked");
        return { text: "I've asked the Builder and will carry on when it answers.", transcript: [] };
      }
      assert.ok(prompt.includes("A request from your fellow bot"), "the asked bot gets the request");
      assert.ok(prompt.includes("isn't") && prompt.includes("own words"), "and is told it isn't the person's words");
      assert.ok(tools.answerRequest && tools.askBack, "with the tools to answer");
      await tools.answerRequest.execute({ answer: "I made the app Plant Watering." });
      return { text: "Sent it back.", transcript: [] };
    }
  });
  await f.ask("Get the Builder to make me a plant watering app");
  assert.equal((await card(f))?.side, "asker", "the asking bot's card shows at once");
  await settle(f);

  const request = await requestOf(f);
  assert.equal(String(request.to_bot_id), f.bots.Builder.id);
  assert.equal(request.status, "done");
  assert.equal(request.answer, "I made the app Plant Watering.");
  assert.equal((await card(f)).status, "done");
  // The asked bot worked on the brief alone (O22): none of the asking chat was in what it read.
  const builderTurns = prompts.filter(([name]) => name === f.name("Builder"));
  assert.ok(builderTurns.length && builderTurns.every(([, , history]) => !history.some((message) => /plant watering app/iu.test(message.body?.text || ""))));
  assert.equal(await lastText(f, f.bots.Builder), "Sent it back.", "what it said is in the asking chat, under its name");
  assert.equal(await lastText(f, f.bots.Asker), "Done: I used it. I made the app Plant Watering.");
  assert.equal(await f.knex("agent_runs").whereIn("conversation_id", f.seats).first(), undefined, "no turn is left claimed");
});

test("the asked bot puts a question back, the asking bot answers, and the work goes on", async (context) => {
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (prompt.includes("asks about what you asked")) {
          assert.ok(tools.answerBot, "the asking bot can answer the question");
          await tools.answerBot.execute({ answer: "Green, please." });
          return { text: "Answered the Builder.", transcript: [] };
        }
        if (prompt.includes("finished what you asked")) return { text: "All done.", transcript: [] };
        await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make a plant app in my favourite colour." });
        return { text: "Asked.", transcript: [] };
      }
      if (prompt.includes('answered your last question: "Green, please."')) {
        await tools.answerRequest.execute({ answer: "A green plant app." });
        return { text: "Finished.", transcript: [] };
      }
      await tools.askBack.execute({ question: "Which colour should it be?" });
      return { text: "I asked which colour.", transcript: [] };
    }
  });
  await f.ask("Have the Builder make a plant app");
  await settle(f);
  const request = await requestOf(f);
  assert.equal(request.status, "done");
  assert.equal(request.questions, 1);
  assert.equal(request.answer, "A green plant app.");
  assert.equal(await lastText(f, f.bots.Asker), "All done.");
});

// The asked bot's question waits on the asking bot's turn: a turn that keeps failing ends the request as Couldn't finish,
// with no question left on its card, so the card doesn't wait for ever and the two bots can be asked again.
test("a question back whose asking bot's turn fails three times stops the request as failed, and the bots can be asked again", async (context) => {
  context.mock.method(console, "warn", () => {});
  let failing = true;
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (prompt.includes("asks about what you asked")) {
          if (failing) throw new Error("The model is down.");
          await tools.answerBot.execute({ answer: "Green, please." });
          return { text: "Answered.", transcript: [] };
        }
        if (prompt) return { text: "Noted.", transcript: [] };
        const asked = await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make a plant app in my favourite colour." });
        return { text: `Asked: ${asked.status || asked.error}`, transcript: [] };
      }
      if (prompt.includes("answered your last question")) {
        await tools.answerRequest.execute({ answer: "A green plant app." });
        return { text: "Finished.", transcript: [] };
      }
      await tools.askBack.execute({ question: "Which colour should it be?" });
      return { text: "I asked which colour.", transcript: [] };
    }
  });
  await f.ask("Have the Builder make a plant app");
  await settle(f);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.question, request.attempts, request.next_step], ["failed", null, 3, null]);
  const shown = await card(f);
  assert.deepEqual([shown.status, shown.question ?? null], ["failed", null], "its card says it couldn't finish, with no question waiting");
  failing = false;
  await f.ask("Ask the Builder again");
  await settle(f);
  const again = await f.knex("bot_requests").where({ conversation_id: f.chat }).orderBy("id").select("status", "answer");
  assert.deepEqual(again, [{ status: "failed", answer: null }, { status: "done", answer: "A green plant app." }], "asked again, the Builder finished");
});

test("an approval asked during a request waits for the person, then the work carries on", async (context) => {
  let builderTurns = 0;
  const f = await setup(context, ["Asker", "Builder"], {
    together: true,
    approvals: { decide: async () => "ask" },
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) {
          await f.askBot(tools, "Builder", "Set up a daily 9am check of the plants.");
          // Only a chat's leader sets up routines there (D-197): the Builder, seated now, leads the room.
          await f.knex("conversations").where({ id: f.chat }).update({ lead_chat_bot_id: f.seats.at(-1) });
        }
        return { text: "OK.", transcript: [] };
      }
      builderTurns += 1;
      if (builderTurns === 1) {
        await tools.createRoutine.execute({ name: "Plant check", schedule: "Every day at 9:00 (UTC)", timezone: "UTC", instructions: "Check the plants.", cron: "0 9 * * *", acknowledgement: "Setting it up" });
        return { text: "It's waiting for the person's OK.", transcript: [] };
      }
      await tools.answerRequest.execute({ answer: "Set up after the person's OK." });
      return { text: "Done.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for a daily plant check");
  await settle(f);
  let request = await requestOf(f);
  assert.equal(request.status, "waiting_approval");
  assert.equal((await card(f)).status, "waiting_approval");
  // The asked bot's approval card is in the asking chat, for Pat (R4).
  const approval = await f.knex("messages").where({ conversation_id: f.chat, kind: "choice", author_bot_id: f.bots.Builder.id }).orderBy("id", "desc").first();
  assert.equal(approval.body.requestId, String(request.id));
  assert.equal(approval.body.for.id, f.pat);
  await f.turns.chat.answerChoice(f.chat, String(approval.id), [approval.body.options[0]], f.as);
  await settle(f);
  request = await requestOf(f, { id: request.id });
  assert.equal(request.status, "done");
  assert.equal(builderTurns, 2);
});

test("limits: no asking a bot already in the job, no second open request, and turns run out", async (context) => {
  const results = {};
  const f = await setup(context, ["Asker", "Middle", "Last"], {
    together: true,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) {
          results.first = await f.askBot(tools, "Middle", "Find out the plan.");
          results.second = await f.askBot(tools, "Middle", "And another thing.");
        }
        return { text: "OK.", transcript: [] };
      }
      if (String(current.id) === String(f.bots.Middle.id)) {
        if (!results.back) {
          results.back = await f.askBot(tools, "Asker", "Ask the asker back.");
          results.onward = await f.askBot(tools, "Last", "Help with the plan.");
        }
        return { text: "Still thinking.", transcript: [] };
      }
      return { text: "Still thinking too.", transcript: [] };
    }
  });
  await f.ask("Ask Middle for the plan");
  await settle(f);
  assert.equal(results.first.status, "asked");
  assert.equal(results.second.error, `You've already asked ${f.name("Middle")} something that isn't finished yet. Wait for that answer first.`);
  assert.equal(results.back.error, `${f.name("Asker")} is already working on this job, so it can't be asked again.`);
  assert.equal(results.onward.status, "asked", "passing it on a second time is allowed");
  const [asker, middle] = f.seats;
  const first = await requestOf(f, { from_chat_bot_id: asker });
  assert.equal(first.status, "failed", "a request that never answers stops after its turns");
  assert.equal(first.turns, REQUEST_LIMITS.turns);
  const onward = await requestOf(f, { from_chat_bot_id: middle });
  assert.equal(onward.depth, 1);
  assert.deepEqual(onward.chain.map(String), [f.bots.Asker.id, f.bots.Middle.id]);
});

test("an asked bot outside the asking chat can't pass the job on", async (context) => {
  let onward = null;
  const f = await setup(context, ["Asker", "Middle", "Last"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Middle"), brief: "Find out the plan." });
        return { text: "OK.", transcript: [] };
      }
      if (String(current.id) === String(f.bots.Middle.id) && !onward) {
        onward = await tools.askBot.execute({ bot: f.name("Last"), brief: "Help with the plan." });
        await tools.answerRequest.execute({ answer: "The plan is Friday." });
      }
      return { text: "Done.", transcript: [] };
    }
  });
  await f.ask("Ask Middle for the plan");
  await settle(f);
  assert.equal(onward.error, "You can't pass this on from here: do it yourself, or say what's needed.", "it has no seat to ask from: its request would be no chat's");
  assert.equal(await f.knex("bot_requests").where({ to_bot_id: f.bots.Last.id }).first(), undefined);
});

test("the person cancels a request; a late answer is ignored", async (context) => {
  let late = null;
  let cancelled = null;
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
        if (prompt.includes("cancelled")) cancelled = prompt;
        return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
      }
      const request = await requestOf(f);
      await f.turns.cancelRequest(request.id, f.as);
      late = await tools.answerRequest.execute({ answer: "Too late." });
      return { text: "Hm.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  const request = await requestOf(f);
  assert.equal(request.status, "cancelled");
  assert.equal(request.answer, null);
  assert.equal(late.status, "closed");
  assert.equal(cancelled, `(Pat cancelled what you asked ${f.name("Builder")} to do. Say so in one line, and don't ask it again unless they want you to.)`, "the asking bot hears it was cancelled");
  // Someone else in the home can't cancel Pat's request.
  const { people: [kim] } = await homeOfPeople(f, ["Kim"]);
  await f.knex("workspace_memberships").insert({ workspace_id: f.homeId, user_id: kim, role_sid: "member", status: "active" });
  await assert.rejects(f.turns.cancelRequest(request.id, memberOptions({ userId: kim, homeId: f.homeId })), { statusCode: 404, code: "bots_request_not_found", message: "That request isn't yours." });
});

test("someone else who can open the asking room still can't cancel the person's request", async (context) => {
  const f = await setup(context, ["Asker", "Builder"], {
    together: true,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id) && !prompt) await f.askBot(tools, "Builder", "Make an app.");
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  const request = await requestOf(f);
  const { people: [kim] } = await homeOfPeople(f, ["Kim"]);
  await f.knex("workspace_memberships").insert({ workspace_id: f.homeId, user_id: kim, role_sid: "member", status: "active" });
  await assert.rejects(f.turns.cancelRequest(request.id, memberOptions({ userId: kim, homeId: f.homeId })), { statusCode: 404, code: "bots_request_not_found", message: "That request isn't yours." });
  assert.notEqual((await requestOf(f)).status, "cancelled");
  await settle(f);
});

/**
 * The request as one side (`armed`: "cancel" or "answer") reads it, with the other side landing just after that read,
 * before its own change: as when the person's Cancel and the asked bot's answer arrive together on two servers.
 */
const raceAfterRead = (race) => (records) => ({
  ...records,
  work: {
    ...records.work,
    request: async (id, options, filters) => {
      const found = await records.work.request(id, options, filters);
      const side = filters?.userId ? "cancel" : "answer";
      if (race.armed === side) {
        race.armed = null;
        await race.other(found);
      }
      return found;
    }
  }
});

test("an answer that lands while the person's Cancel is on its way stands: the Cancel changes nothing", async (context) => {
  const race = { armed: null, other: null };
  let cancelled = null;
  const f = await setup(context, ["Asker", "Builder"], {
    records: raceAfterRead(race),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        race.other = () => tools.answerRequest.execute({ answer: "Made it." });
        race.armed = "cancel";
        cancelled = await f.turns.cancelRequest((await requestOf(f)).id, f.as);
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.answer], ["done", "Made it."]);
  assert.deepEqual(cancelled, { status: "done" }, "the Cancel says it was already done");
  assert.equal((await card(f)).status, "done");
});

test("a Cancel that lands while the asked bot's answer is on its way stands: the answer is refused", async (context) => {
  const race = { armed: null, other: null };
  let late = null;
  const f = await setup(context, ["Asker", "Builder"], {
    records: raceAfterRead(race),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        race.other = (request) => f.turns.cancelRequest(request.id, f.as);
        race.armed = "answer";
        late = await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
      return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.answer], ["cancelled", null]);
  assert.equal(late.status, "closed");
  assert.equal((await card(f)).status, "cancelled");
  assert.equal(await lastText(f, f.bots.Asker), "Cancelled, as you asked.");
});

test("a Cancel that lands while the asked bot's question back is on its way stands: the question is refused", async (context) => {
  const race = { armed: null, other: null };
  let late = null;
  const f = await setup(context, ["Asker", "Builder"], {
    records: raceAfterRead(race),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        if (!late) {
          race.other = (request) => f.turns.cancelRequest(request.id, f.as);
          race.armed = "answer";
          late = await tools.askBack.execute({ question: "Which colour should it be?" });
        }
        return { text: "Asked.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
      return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.question, request.questions], ["cancelled", null, 0]);
  assert.deepEqual(late, { status: "closed", note: "That request was cancelled or already finished." });
  assert.equal((await card(f)).status, "cancelled");
  assert.equal(await lastText(f, f.bots.Asker), "Cancelled, as you asked.");
});

test("a Cancel that lands while the asking bot's answer to a question is on its way stands: the answer is refused", async (context) => {
  const race = { armed: null, other: null };
  let asked = false;
  let late = null;
  const f = await setup(context, ["Asker", "Builder"], {
    records: raceAfterRead(race),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make a plant app in my favourite colour." });
        if (prompt?.includes("asks about what you asked") && !late) {
          race.other = (request) => f.turns.cancelRequest(request.id, f.as);
          race.armed = "answer";
          late = await tools.answerBot.execute({ answer: "Green, please." });
        }
        return { text: prompt?.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
      }
      if (!asked) {
        asked = true;
        await tools.askBack.execute({ question: "Which colour should it be?" });
      }
      return { text: "Waiting.", transcript: [] };
    }
  });
  await f.ask("Have the Builder make a plant app");
  await settle(f);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.reply], ["cancelled", null]);
  assert.deepEqual(late, { status: "closed", note: "There's no question waiting for an answer any more." });
  assert.equal((await card(f)).status, "cancelled");
});

test("a bot asking another the same thing twice at once makes one request: the second is told to wait for the first", async (context) => {
  const race = { armed: false, other: null };
  const results = [];
  const f = await setup(context, ["Asker", "Builder"], {
    // The first ask finds no open request, then the second asks in full before the first makes its own.
    records: (records) => ({
      ...records,
      work: {
        ...records.work,
        openRequestBetween: async (...args) => {
          const open = await records.work.openRequestBetween(...args);
          if (race.armed) {
            race.armed = false;
            await race.other();
          }
          return open;
        }
      }
    }),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id) && !prompt) {
        race.other = async () => results.push(await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app, second." }));
        race.armed = true;
        results.push(await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." }));
      }
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  assert.deepEqual(results.map((result) => result.status ?? result.error), [
    "asked",
    `You've already asked ${f.name("Builder")} something that isn't finished yet. Wait for that answer first.`
  ]);
  const requests = await f.knex("bot_requests").where({ conversation_id: f.chat }).pluck("brief");
  assert.deepEqual(requests, ["Make an app, second."]);
});

/** How long the asked bot's model call would stream: a Cancel must end it long before. */
const STREAMS_FOR_MS = 20_000;

/**
 * A Cancel pressed while the asked bot works, against a stand-in of its model call: it streams for STREAMS_FOR_MS unless
 * its signal stops it, and then asks for save_skill, a tool that changes data, and says it's done, as a turn left
 * running after Cancel would. `cancelFrom(kit)` is the turns the person's Cancel reaches (this server or another), and
 * `afterCancel()` what passes after it, before the step is waited for. Answers what the turn saw and did, and how long
 * its stop took after the Cancel.
 */
async function cancelWhileStreaming(context, { cancelFrom, afterCancel = async () => {}, ...options } = {}) {
  context.mock.method(console, "warn", () => {});
  const seen = { started: false, stoppedBy: null, stoppedAfter: null, saved: [], told: null };
  let cancelledAt = null;
  let startedNow = null;
  const started = new Promise((resolve) => (startedNow = resolve));
  const reply = (f) => async (current, _history, tools, _state, prompt, { signal }) => {
    if (String(current.id) === String(f.bots.Builder.id)) {
      seen.started = true;
      startedNow();
      seen.stoppedBy = await new Promise((resolve) => {
        const late = setTimeout(() => resolve(null), STREAMS_FOR_MS);
        signal?.addEventListener("abort", () => {
          clearTimeout(late);
          resolve(signal.reason);
        }, { once: true });
      });
      if (seen.stoppedBy) {
        seen.stoppedAfter = performance.now() - cancelledAt;
        throw seen.stoppedBy;
      }
      await tools.saveSkill.execute({ name: "Plant app", description: "Makes the plant app.", instructions: "Make it." });
      return { text: "Made the app anyway.", transcript: [] };
    }
    if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
    if (prompt.includes("cancelled")) seen.told = prompt;
    return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
  };
  const integrations = { createSkill: async (skill) => (seen.saved.push(skill.name), { ...skill, id: "skill-1" }) };
  const f = await setup(context, ["Asker", "Builder"], { integrations, reply: (...args) => reply(f)(...args), ...options });
  await f.ask("Ask the Builder for an app");
  const stepping = f.turns.requests.runDue();
  // The Builder's turn starts, or the step ends without it.
  await Promise.race([started, stepping]);
  assert.ok(seen.started, "the Builder started its turn");
  const turns = await cancelFrom(f, reply);
  const request = await requestOf(f);
  cancelledAt = performance.now();
  await turns.cancelRequest(request.id, f.as);
  await afterCancel();
  await stepping;
  await settle(f);
  return { f, seen, request };
}

/** What a Cancel that stopped the asked bot's turn leaves: nothing it would do or say after, and the asking bot told. */
async function assertStopped({ f, seen, request }) {
  assert.equal(seen.stoppedBy?.message, `Bot request ${request.id} was cancelled by the person it's for, so its step stopped.`, "the Cancel ended its model call");
  assert.ok(seen.stoppedAfter < STREAMS_FOR_MS / 4, `long before the call would have ended (${Math.round(seen.stoppedAfter)} ms)`);
  assert.deepEqual(seen.saved, [], "the tool it would have called next never ran");
  assert.equal(await lastText(f, f.bots.Builder), undefined, "nothing it would have said is posted");
  const after = await requestOf(f);
  assert.deepEqual([after.status, after.answer, after.attempts, after.next_step], ["cancelled", null, 0, null], "cancelled, not a failed attempt, and nothing left to run");
  assert.equal(seen.told, `(Pat cancelled what you asked ${f.name("Builder")} to do. Say so in one line, and don't ask it again unless they want you to.)`, "the asking bot hears it was cancelled");
  assert.equal(await lastText(f, f.bots.Asker), "Cancelled, as you asked.");
  assert.equal(await f.knex("agent_runs").whereIn("conversation_id", f.seats).first(), undefined, "no turn is left claimed");
}

test("the person's Cancel stops the asked bot's turn at once, mid model call: the tool it would call next never runs, and nothing it would say is posted", async (context) => {
  await assertStopped(await cancelWhileStreaming(context, { cancelFrom: (f) => f.turns }));
});

test("a Cancel on another server stops the asked bot's turn at its next heartbeat, mid model call", async (context) => {
  // The step's heartbeat (botRequests.js) beats only when the test moves its clock, at its real length.
  const clock = moduleClock(context, "bots/src/server/botRequests.js");
  await assertStopped(await cancelWhileStreaming(context, {
    cancelFrom: async (f, reply) => {
      const other = await startChatTurns(context, { reply: (...args) => reply(f)(...args) });
      return other.turns;
    },
    afterCancel: () => clock.advance(RUN_LIMITS.heartbeatMs)
  }));
});

test("a Cancel just after the asked bot's step is picked up, before it starts working, ends the step there: the request stays cancelled and the bot never works on it", async (context) => {
  let builderTurns = 0;
  let told = null;
  let cancelledAt = null;
  // Where the step is picked up: once the asked bot's first step is claimed, the person cancels, before the step runs.
  const cancelOnPickUp = (records) => ({
    ...records,
    work: {
      ...records.work,
      claimRequest: async (...args) => {
        const claimed = await records.work.claimRequest(...args);
        if (claimed?.nextStep === "target_turn" && !cancelledAt) {
          cancelledAt = claimed.status;
          await f.turns.cancelRequest(claimed.id, f.as);
        }
        return claimed;
      }
    }
  });
  const f = await setup(context, ["Asker", "Builder"], {
    records: cancelOnPickUp,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        builderTurns += 1;
        await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
      if (prompt.includes("cancelled")) told = prompt;
      return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for an app");
  await settle(f);
  assert.equal(cancelledAt, "queued", "the Cancel came after the step was picked up, while the request was still queued");
  assert.equal(builderTurns, 0, "the asked bot never worked on it");
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.answer, request.turns, request.attempts, request.next_step], ["cancelled", null, 0, 0, null], "it stays cancelled");
  assert.equal((await card(f)).status, "cancelled", "and its card says so");
  assert.equal(await lastText(f, f.bots.Builder), undefined, "the asked bot said nothing");
  assert.equal(told, `(Pat cancelled what you asked ${f.name("Builder")} to do. Say so in one line, and don't ask it again unless they want you to.)`, "the asking bot hears it was cancelled");
  assert.equal(await lastText(f, f.bots.Asker), "Cancelled, as you asked.");
  assert.equal(await f.knex("agent_runs").whereIn("conversation_id", f.seats).first(), undefined, "no turn is left claimed");
});

test("a step whose server stopped is picked up by another server", async (context) => {
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." });
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  await f.drain(10000);
  // Pretend the first server took the next step and then stopped: its lease runs out.
  await f.knex("bot_requests").where({ conversation_id: f.chat }).update({ status: "working", answer: null, next_step: "target_turn", lease_until: f.knex.raw("now() - interval '1 second'"), run_after: f.knex.fn.now() });
  await f.knex("agent_runs").whereIn("conversation_id", f.seats).del();
  await settle(f);
  const request = await requestOf(f);
  assert.equal(request.status, "done");
  assert.equal(request.answer, "Made it.");
});

// A step's heartbeat renews its lease while the turn runs, without waiting for the renewal (botRequests.js). On a busy
// machine a renewal can reach the database only after the step has ended and let go of its lease: it must not take the
// lease back, or the next step (here the asking bot's turn with the answer) waits two minutes for a lease no server
// holds, with no attempt or error to show for it.
test("a heartbeat that lands after its step let go of the lease doesn't take it back: the asking bot's turn runs at once", async (context) => {
  // The step's heartbeat beats only when the test moves its clock, at its real length.
  const clock = moduleClock(context, "bots/src/server/botRequests.js");
  const slow = { armed: false, land: null, renewed: 0 };
  const f = await setup(context, ["Asker", "Builder"], {
    records: (records) => ({
      ...records,
      work: {
        ...records.work,
        // The armed renewal waits until the step's next change lets go of its lease, and lands just after it.
        extendLease: (...args) => {
          if (!slow.armed) return records.work.extendLease(...args);
          slow.armed = false;
          return new Promise((resolve, reject) => {
            slow.land = () => records.work.extendLease(...args).then(() => (slow.renewed += 1)).then(resolve, reject);
          });
        },
        changeRequest: async (id, changes, options, filters) => {
          const changed = await records.work.changeRequest(id, changes, options, filters);
          if (changes.leaseUntil === null && slow.land) {
            const land = slow.land;
            slow.land = null;
            await land();
          }
          return changed;
        }
      }
    }),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        // Its turn outlasts a heartbeat.
        slow.armed = true;
        await clock.advance(RUN_LIMITS.heartbeatMs);
        await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." });
      return { text: prompt ? "All done." : "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  await f.drain(10000);
  await f.turns.requests.runDue();
  await f.drain(10000);
  assert.equal(slow.renewed, 1, "the heartbeat's renewal landed after the step let go");
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.next_step, request.lease_until, request.attempts], ["done", null, null, 0]);
  assert.equal(await lastText(f, f.bots.Asker), "All done.");
});

test("a server that stops hands its request's step over at once: the asked bot's turn stops mid model call, and another server carries it on straight away", async (context) => {
  context.mock.method(console, "warn", () => {});
  const notices = sharedNotices();
  let started = false;
  let stoppedBy = null;
  let startedNow = null;
  const startedHere = new Promise((resolve) => (startedNow = resolve));
  let answeredNow = null;
  const answeredThere = new Promise((resolve) => (answeredNow = resolve));
  const asker = (current, tools, prompt) => (String(current.id) !== String(f.bots.Builder.id) && !prompt
    ? tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." })
    : null);
  // On this server the Builder's model call answers 25 s on, unless something stops it first.
  const f = await setup(context, ["Asker", "Builder"], {
    notices,
    reply: async (current, _history, tools, _state, prompt, { signal }) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        started = true;
        startedNow();
        stoppedBy = await new Promise((resolve) => {
          const late = setTimeout(() => resolve(null), 25_000);
          signal?.addEventListener("abort", () => {
            clearTimeout(late);
            resolve(signal.reason);
          }, { once: true });
        });
        if (stoppedBy) throw stoppedBy;
        await tools.answerRequest.execute({ answer: "Made it late, on the stopping server." });
        return { text: "Sent.", transcript: [] };
      }
      await asker(current, tools, prompt);
      return { text: "OK.", transcript: [] };
    }
  });
  // The other server's Builder answers.
  const other = await startChatTurns(context, {
    notices,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        await tools.answerRequest.execute({ answer: "Made it on the other server." });
        answeredNow();
        return { text: "Sent.", transcript: [] };
      }
      await asker(current, tools, prompt);
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  const stepping = f.turns.requests.runDue();
  // This server's Builder starts its turn, or the step ends without it.
  await Promise.race([startedHere, stepping]);
  assert.ok(started, "this server's Builder started its turn");
  // The other server's loop: it looks once now (the step is this server's), and its own interval runs on a clock the
  // test never moves, so only the notice can wake it again.
  moduleClock(context, "bots/src/server/botRequests.js");
  const runner = other.turns.requests.start();
  context.after(() => runner.drain(1000));

  const stopping = performance.now();
  await f.turns.requests.start().drain(20_000);
  const took = performance.now() - stopping;
  await stepping;
  // The other server's Builder answers, woken by the handover's notice alone; a coarse bound fails a handover that never comes.
  let bound = null;
  await Promise.race([answeredThere, new Promise((resolve) => (bound = setTimeout(resolve, 10_000)))]);
  clearTimeout(bound);
  await f.drain(10000);
  await other.drain(10000);
  assert.ok(took < 5000, `handed over without waiting for the drain's time (${Math.round(took)} ms)`);
  assert.ok(stoppedBy instanceof RunTakenOver, `the stop ended its model call (${stoppedBy})`);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.answer, request.attempts, request.turns], ["done", "Made it on the other server.", 0, 1], "carried on as the same turn, no attempt counted");
});

test("a job is passed on at most twice, and a request past its time stops", async (context) => {
  const results = {};
  const f = await setup(context, ["Asker", "Middle", "Last", "Extra"], {
    together: true,
    reply: async (current, _history, tools, _state, prompt) => {
      const is = (key) => String(current.id) === String(f.bots[key].id);
      if (is("Asker") && !prompt) results.first = await f.askBot(tools, "Middle", "Plan the week.");
      if (is("Middle") && !results.second) results.second = await f.askBot(tools, "Last", "Check the diary.");
      if (is("Last") && !results.third) results.third = await f.askBot(tools, "Extra", "And one more.");
      return { text: "Thinking.", transcript: [] };
    }
  });
  await f.ask("Ask Middle to plan the week");
  await settle(f);
  assert.equal(results.first.status, "asked");
  assert.equal(results.second.status, "asked", "passed on a second time");
  assert.equal(results.third.error, "This job has already been passed on as far as it can go. Do it yourself, or tell the person what's needed.", "but not a third");

  // A request whose 30 minutes ran out stops as Couldn't finish, and the asking bot hears so.
  const [late] = await f.knex("bot_requests").where({ conversation_id: f.chat, from_chat_bot_id: f.seats[0] }).update({ status: "working", next_step: "target_turn", turns: 0, deadline_at: f.knex.raw("now() - interval '1 minute'"), lease_until: null, run_after: f.knex.fn.now() }).returning("*");
  await settle(f);
  assert.equal((await requestOf(f, { id: late.id })).status, "failed");
  const lateCard = await f.knex("messages").where({ conversation_id: f.chat, kind: "bot_request" }).whereRaw("body->>'requestId' = ?", [String(late.id)]).first();
  assert.equal(lateCard.body.status, "failed", "its card in the asking chat says so");
});

test("an asked bot gets at most three questions back", async (context) => {
  const answers = [];
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make something." });
        return { text: "OK.", transcript: [] };
      }
      if (!answers.length) {
        for (let count = 0; count < 4; count += 1) answers.push(await tools.askBack.execute({ question: `Question ${count + 1}?` }));
      }
      return { text: "Asked.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for something");
  await settle(f);
  assert.deepEqual(answers.slice(0, 3).map((answer) => answer.status), ["asked", "asked", "asked"]);
  assert.equal(answers[3].error, "You've asked enough questions about this request. Decide for yourself with what you have, or answer with what you could do.");
  assert.equal((await requestOf(f)).questions, 3);
});

// An archived bot takes no requests (D-108): one asked before it was archived ends as a request past its time does.
test("a request whose asked bot was archived before its turn stops as Couldn't finish: its card says so, and the asking bot hears it", async (context) => {
  const f = await setup(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        await tools.answerRequest.execute({ answer: "Here it is." });
        return { text: "Sent it back.", transcript: [] };
      }
      if (prompt.includes("couldn't finish what you asked")) return { text: "The Builder couldn't take that on.", transcript: [] };
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make something." });
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for something");
  await settle(f);
  // Its next turn is due again, as it was before the Builder answered, and the Builder is archived meanwhile.
  const [due] = await f.knex("bot_requests").where({ conversation_id: f.chat })
    .update({ status: "working", answer: null, next_step: "target_turn", turns: 0, lease_until: null, run_after: f.knex.fn.now() })
    .returning("*");
  await f.knex("messages").where({ id: due.message_id }).update({ body: f.knex.raw("jsonb_set(body, '{status}', '\"working\"')") });
  await f.knex("bots").where({ id: f.bots.Builder.id }).update({ archived_at: f.knex.fn.now() });
  await settle(f);
  assert.equal((await requestOf(f)).status, "failed");
  assert.equal((await card(f)).status, "failed", "its card in the asking chat says so");
  assert.equal(await lastText(f, f.bots.Asker), "The Builder couldn't take that on.", "the asking bot hears it couldn't be finished");
});
