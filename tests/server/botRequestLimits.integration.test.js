import assert from "node:assert/strict";
import test from "node:test";
import { REQUEST_LIMITS } from "../../packages/bots/src/server/botRequests.js";
import { askingChat, requestOf, settle } from "../support/botRequestChats.mjs";

// The limits of bots asking bots (D-46), against the disposable test database, with scripted replies in place of the
// model: no asking a bot already in the job or one already asked, a job passed on at most twice and only from the
// asking chat, and a request's turns and time running out (tests/support/botRequestChats.mjs). A scenario that proves
// several limits runs once, each limit a subtest of its own.

// One scenario, each of its limits a subtest of its own, so a broken one fails alone, by its name.
test("the limits on one asking chat", async (context) => {
  const results = {};
  const f = await askingChat(context, ["Asker", "Middle", "Last"], {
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
  const [asker, middle] = f.seats;

  await context.test("no second open request to the same bot", () => {
    assert.equal(results.second.error, `You've already asked ${f.name("Middle")} something that isn't finished yet. Wait for that answer first.`);
  });

  await context.test("no asking a bot already in the job", () => {
    assert.equal(results.back.error, `${f.name("Asker")} is already working on this job, so it can't be asked again.`);
  });

  await context.test("a request that never answers stops once its turns run out", async () => {
    const first = await requestOf(f, { from_chat_bot_id: asker });
    assert.deepEqual([first.status, first.turns], ["failed", REQUEST_LIMITS.turns]);
  });

  await context.test("a request passed on is one deep, with the chain that passed it", async () => {
    assert.equal(results.onward.status, "asked");
    const onward = await requestOf(f, { from_chat_bot_id: middle });
    assert.deepEqual([onward.depth, onward.chain.map(String)], [1, [f.bots.Asker.id, f.bots.Middle.id]]);
  });
});

test("an asked bot outside the asking chat can't pass the job on", async (context) => {
  let onward = null;
  const f = await askingChat(context, ["Asker", "Middle", "Last"], {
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

test("a bot asking another the same thing twice at once makes one request: the second is told to wait for the first", async (context) => {
  const race = { armed: false, other: null };
  const results = [];
  const f = await askingChat(context, ["Asker", "Builder"], {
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

test("a job passed on, then a request past its time", async (context) => {
  const results = {};
  const f = await askingChat(context, ["Asker", "Middle", "Last", "Extra"], {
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

  await context.test("is passed on a second time, but not a third", () => {
    assert.deepEqual([results.second.status, results.third.error], [
      "asked", "This job has already been passed on as far as it can go. Do it yourself, or tell the person what's needed."
    ]);
  });

  // A request whose 30 minutes ran out stops as Couldn't finish, and the asking bot hears so.
  await context.test("stops once its time ran out, its card in the asking chat saying so", async () => {
    const [late] = await f.knex("bot_requests").where({ conversation_id: f.chat, from_chat_bot_id: f.seats[0] }).update({ status: "working", next_step: "target_turn", turns: 0, deadline_at: f.knex.raw("now() - interval '1 minute'"), lease_until: null, run_after: f.knex.fn.now() }).returning("*");
    await settle(f);
    assert.equal((await requestOf(f, { id: late.id })).status, "failed");
    const lateCard = await f.knex("messages").where({ conversation_id: f.chat, kind: "bot_request" }).whereRaw("body->>'requestId' = ?", [String(late.id)]).first();
    assert.equal(lateCard.body.status, "failed", "its card in the asking chat says so");
  });
});

