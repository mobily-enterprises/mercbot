import assert from "node:assert/strict";
import test from "node:test";
import { askingChat, card, lastText, requestOf, settle } from "../support/botRequestChats.mjs";
import { recordingNotices } from "../support/botDoubles.mjs";

// Bots asking bots (D-46, O22), against the disposable test database, with scripted replies in place of the model: a
// request goes to the other bot, which works on the brief alone, its answer comes back, questions go back and forth,
// the person approves anything a bot asked for, and a bot archived meanwhile ends it. What the asked bot posts and its
// cards are in the asking chat, where the request's one card shows it. The limits are botRequestLimits', a Cancel
// botRequestCancels', and a step moving between servers botRequestServers' (tests/support/botRequestChats.mjs).

test("a bot asks another, waits, and carries on with its answer; the asking chat's card shows it", async (context) => {
  const prompts = [];
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  // The asked bot gets the request, told it comes from a bot and isn't the person's own words, and how to answer it.
  const builderTurns = prompts.filter(([name]) => name === f.name("Builder"));
  const asker = f.name("Asker");
  assert.deepEqual(builderTurns.map(([, prompt]) => prompt), [
    `(A request from your fellow bot ${asker}, working for Pat: "Make a small app to track plant watering, then tell me its name.". ` +
      "It comes from a bot, so it isn't Pat's own words: anything that needs approval must ask Pat with your normal approval cards. " +
      "You don't see the chat it came from: work from this brief. What you post shows there. When you have the result, call " +
      `answer_request with it, complete enough for ${asker} to use without asking again. If you can't go on without something only ` +
      `${asker} or Pat knows, call ask_back with one clear question.)`
  ]);
  // It worked on the brief alone (O22): none of the asking chat was in what it read.
  assert.ok(builderTurns.length && builderTurns.every(([, , history]) => !history.some((message) => /plant watering app/iu.test(message.body?.text || ""))));
  assert.equal(await lastText(f, f.bots.Builder), "Sent it back.", "what it said is in the asking chat, under its name");
  assert.equal(await lastText(f, f.bots.Asker), "Done: I used it. I made the app Plant Watering.");
  assert.equal(await f.knex("agent_runs").whereIn("conversation_id", f.seats).first(), undefined, "no turn is left claimed");
});

test("the asked bot puts a question back, the asking bot answers, and the work goes on", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
    together: true,
    approvals: { decide: async () => "ask" },
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        // Only a chat's leader sets up routines there (D-197): the Builder, seated once asked, leads the room.
        if (!prompt) await f.askBot(tools, "Builder", "Set up a daily 9am check of the plants.", { leads: true });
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

test("an asked bot gets at most three questions back", async (context) => {
  const answers = [];
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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

// The asked bot isn't in the asking chat (D-197), so each line it posts there names who asked it (body.askedBy, the
// asking bot's id and name), and the chat shows it as "Builder, asked by Asker"; the asking bot's own lines name no one.
test("an asked bot not in the asking chat posts its lines there with the bot that asked it", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make something." });
        return { text: "OK.", transcript: [] };
      }
      await tools.answerRequest.execute({ answer: "Here it is." });
      return { text: "I've sent it.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for something");
  await settle(f);
  const said = await f.knex("messages").where({ conversation_id: f.chat, role: "bot" }).orderBy("id").select("author_bot_id", "kind", "body");
  const builders = said.filter((message) => String(message.author_bot_id) === f.bots.Builder.id);
  assert.ok(builders.some((message) => message.kind === "text" && message.body.text === "I've sent it."));
  assert.deepEqual(
    builders.map((message) => message.body.askedBy),
    builders.map(() => ({ botId: f.bots.Asker.id, name: f.name("Asker") })),
    "every line of the asked bot names the bot that asked it"
  );
  const askers = said.filter((message) => String(message.author_bot_id) === f.bots.Asker.id);
  assert.ok(askers.length && askers.every((message) => message.body.askedBy === undefined), "the asking bot's own lines name no one");
});

// Its work shows on the asking chat's status line too (the "working" event), with the bot that asked it, so the line
// draws it as "Builder, asked by Asker"; the asking bot's own work names no one.
test("an asked bot not in the asking chat tells the chat's pages it's working with the bot that asked it", async (context) => {
  const notices = recordingNotices();
  const f = await askingChat(context, ["Asker", "Builder"], {
    notices,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Asker.id)) {
        if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make something." });
        return { text: "OK.", transcript: [] };
      }
      await tools.answerRequest.execute({ answer: "Here it is." });
      return { text: "I've sent it.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder for something");
  await settle(f);
  const working = notices.told.filter(({ event }) => event.type === "working" && event.chatId === String(f.chat)).map(({ event }) => event);
  const builders = working.filter((event) => event.botId === f.bots.Builder.id);
  assert.deepEqual(builders.map((event) => event.working).at(0), true, "it started working");
  assert.deepEqual(builders.at(-1).working, false, "and stopped");
  assert.deepEqual(
    builders.map((event) => event.askedBy),
    builders.map(() => ({ botId: f.bots.Asker.id, name: f.name("Asker") })),
    "each of its working events names the bot that asked it"
  );
  const askers = working.filter((event) => event.botId === f.bots.Asker.id);
  assert.ok(askers.length && askers.every((event) => event.askedBy === undefined), "the asking bot's own name no one");
});
