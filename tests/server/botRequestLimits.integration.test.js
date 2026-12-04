import assert from "node:assert/strict";
import test from "node:test";
import { REQUEST_LIMITS } from "../../packages/bots/src/server/botRequests.js";
import { askingChat, requestOf, settle } from "../support/botRequestChats.mjs";

// The limits of bots asking bots (D-46), against the disposable test database, with scripted replies in place of the
// model: no asking a bot already in the job or one already asked, a job passed on at most twice and only from the
// asking chat, and a request's turns and time running out (tests/support/botRequestChats.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("limits: no asking a bot already in the job, no second open request, and turns run out", async (context) => {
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

test("a job is passed on at most twice, and a request past its time stops", async (context) => {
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
  assert.equal(results.second.status, "asked", "passed on a second time");
  assert.equal(results.third.error, "This job has already been passed on as far as it can go. Do it yourself, or tell the person what's needed.", "but not a third");

  // A request whose 30 minutes ran out stops as Couldn't finish, and the asking bot hears so.
  const [late] = await f.knex("bot_requests").where({ conversation_id: f.chat, from_chat_bot_id: f.seats[0] }).update({ status: "working", next_step: "target_turn", turns: 0, deadline_at: f.knex.raw("now() - interval '1 minute'"), lease_until: null, run_after: f.knex.fn.now() }).returning("*");
  await settle(f);
  assert.equal((await requestOf(f, { id: late.id })).status, "failed");
  const lateCard = await f.knex("messages").where({ conversation_id: f.chat, kind: "bot_request" }).whereRaw("body->>'requestId' = ?", [String(late.id)]).first();
  assert.equal(lateCard.body.status, "failed", "its card in the asking chat says so");
});
