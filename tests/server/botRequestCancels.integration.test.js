import assert from "node:assert/strict";
import test from "node:test";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { askingChat, card, lastText, requestOf, settle } from "../support/botRequestChats.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// The person's Cancel of a request between bots (D-46), against the disposable test database, with scripted replies in
// place of the model: only the person it's for cancels it, a Cancel and an answer arriving together end as whichever
// landed first, and a Cancel stops the asked bot's turn where it is (tests/support/botRequestChats.mjs).

test("the person cancels a request; a late answer is ignored", async (context) => {
  let late = null;
  let cancelled = null;
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  // Someone else in the home, not in the asking chat, can't cancel Pat's request.
  const { people: [kim] } = await homeOfPeople(f, ["Kim"]);
  await f.knex("workspace_memberships").insert({ workspace_id: f.homeId, user_id: kim, role_sid: "member", status: "active" });
  await assert.rejects(f.turns.cancelRequest(request.id, memberOptions({ userId: kim, homeId: f.homeId })), { statusCode: 404, code: "bots_request_not_found", message: "That request isn't yours." });
});

test("someone else who can open the asking room still can't cancel the person's request", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  // Kim is one of the room's people: she reads the request's card there.
  await f.knex("chat_people").insert({ workspace_id: f.homeId, conversation_id: f.chat, user_id: kim });
  await assert.rejects(f.turns.cancelRequest(request.id, memberOptions({ userId: kim, homeId: f.homeId })), { statusCode: 404, code: "bots_request_not_found", message: "That request isn't yours." });
  assert.equal((await requestOf(f)).status, "working", "the asked bot still on it, not cancelled");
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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

/**
 * How long the asked bot's model call would stream, on a clock this file holds (moduleClock): the test never moves it,
 * so the call ends only when a Cancel stops it; a Cancel that stops nothing leaves the step waiting, until the runner's
 * time limit ends the test.
 */
const STREAMS_FOR_MS = 20_000;

/**
 * A Cancel pressed while the asked bot works, against a stand-in of its model call: it streams for STREAMS_FOR_MS unless
 * its signal stops it, and then asks for save_skill, a tool that changes data, and says it's done, as a turn left
 * running after Cancel would. `cancelFrom(kit)` is the turns the person's Cancel reaches (this server or another), and
 * `afterCancel()` what passes after it, before the step is waited for. Answers what the turn saw and did.
 */
async function cancelWhileStreaming(context, { cancelFrom, afterCancel = async () => {}, ...options } = {}) {
  context.mock.method(console, "warn", () => {});
  moduleClock(context, "botRequestCancels.integration.test.js");
  const seen = { started: false, stoppedBy: null, saved: [], told: null };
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
      if (seen.stoppedBy) throw seen.stoppedBy;
      await tools.saveSkill.execute({ name: "Plant app", description: "Makes the plant app.", instructions: "Make it." });
      return { text: "Made the app anyway.", transcript: [] };
    }
    if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make an app." });
    if (prompt.includes("cancelled")) seen.told = prompt;
    return { text: prompt.includes("cancelled") ? "Cancelled, as you asked." : "OK.", transcript: [] };
  };
  const integrations = { createSkill: async (skill) => (seen.saved.push(skill.name), { ...skill, id: "skill-1" }) };
  const f = await askingChat(context, ["Asker", "Builder"], { integrations, reply: (...args) => reply(f)(...args), ...options });
  await f.ask("Ask the Builder for an app");
  const stepping = f.turns.requests.runDue();
  // The Builder's turn starts, or the step ends without it.
  await Promise.race([started, stepping]);
  assert.ok(seen.started, "the Builder started its turn");
  const turns = await cancelFrom(f, reply);
  const request = await requestOf(f);
  await turns.cancelRequest(request.id, f.as);
  await afterCancel();
  await stepping;
  await settle(f);
  return { f, seen, request };
}

/** What a Cancel that stopped the asked bot's turn leaves: nothing it would do or say after, and the asking bot told. */
async function assertStopped({ f, seen, request }) {
  // The call's own end is on a clock nothing moves: only the Cancel could have ended it.
  assert.equal(seen.stoppedBy?.message, `Bot request ${request.id} was cancelled by the person it's for, so its step stopped.`, "the Cancel ended its model call");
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
  const f = await askingChat(context, ["Asker", "Builder"], {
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
