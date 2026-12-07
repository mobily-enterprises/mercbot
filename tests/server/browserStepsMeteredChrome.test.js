import assert from "node:assert/strict";
import test from "node:test";
import { createMeter, refusalOf, refuseWork } from "../../packages/account/src/server/meter.js";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";
import { startStandInModel } from "../../tools/standInModel.mjs";

// D-269 with a real Chromium (tests/support/chromeComputers.mjs): Stagehand's extension asks Stagehand's model for a
// browser step over the browser's connection, which the computer's wake opened, so a call answered as that connection's
// data arrives would be the wake's work, for whoever woke the computer: on a computers server, a wake forwarded from no
// one's work was tracked for no one, and each step after it was recorded with no home, person or bot. Each call is the
// step's, held before it goes out for the home, person and bot whose step it is, and one asked with no step under way
// is refused before it goes out.

/** A recorder that keeps each AI call as it was opened (meter.js `open`), and how it ended; `refusing` refuses them. */
function keptCalls() {
  const calls = [];
  const kept = {
    calls,
    refusing: null,
    open: async (call) => {
      if (kept.refusing) throw kept.refusing;
      calls.push({ call, outcome: null });
      return { id: String(calls.length) };
    },
    finish: async (ticket, outcome) => {
      calls[Number(ticket.id) - 1].outcome = outcome;
    }
  };
  return kept;
}

/** A bot's computer on a server of its own, its browser steps' model the stand-in, woken for no one's work. */
async function wokenForNoOne(context) {
  const model = await startStandInModel();
  context.after(() => model.stop());
  const site = await standInSite(context);
  const recorder = keptCalls();
  const meter = createMeter({ recorder });
  const { server, stagehands } = await servers(context, { env: { APP_ENV: "test", AI_PREMIUM_PROVIDER: "together", MERCBOT_TEST_AI_URL: model.url } });
  const computer = server("first");
  // As the internal route ran a wake another server forwarded from no one's work (a person opening the computer's
  // screen): tracked, for no one.
  await meter.track({}, () => computer.browse(BOT, `${site}/login`));
  return { model, recorder, meter, computer, stagehand: stagehands[0] };
}

const ANNA = Object.freeze({ userId: "11", botId: BOT, workspaceId: "3" });

test("a browser step's model call is held for the home, person and bot whose step it is, not for whoever woke the computer", { skip: missing || false }, async (context) => {
  const { model, recorder, meter, computer } = await wokenForNoOne(context);

  const step = await meter.track(ANNA, () => computer.act(BOT, "Scroll down to the Sign in button"));

  assert.equal(step.success, true, step.message);
  assert.deepEqual(recorder.calls.map(({ call }) => [call.workspaceId, call.userId, call.botId, call.work, call.kind, call.provider]), [
    ["3", "11", BOT, "browser", "premium", "together"]
  ]);
  assert.equal(recorder.calls[0].outcome.state, "done", "recorded once it answered");
  assert.deepEqual(model.requests.map((request) => request.kind), ["premium"], "sent once, to the premium AI");
});

test("Stagehand asking its model with no step under way is refused, and nothing is sent or recorded", { skip: missing || false }, async (context) => {
  const { model, recorder, stagehand } = await wokenForNoOne(context);
  const sent = model.requests.length;

  await assert.rejects(stagehand.act("Click the Sign in button"), /no step under way on the computer, so nothing was sent/u);

  assert.deepEqual([recorder.calls.length, model.requests.length], [0, sent]);
});

// D-281: a step whose model call the meter refused fails with that refusal as the meter made it, through Stagehand's
// extension and back, so the bot's turn reads what it asks of whom.
test("a browser step whose model call is refused fails with that refusal, its ask kept", { skip: missing || false }, async (context) => {
  const { recorder, meter, computer } = await wokenForNoOne(context);
  const ask = { userId: "11", title: "Agree to how Mercbot uses AI", body: "Read how it uses AI, then agree.", actionLabel: "Review and agree", code: "ai_terms" };
  recorder.refusing = refuseWork("Agree first.", { code: "agree_first", ask });

  const refused = await meter.track(ANNA, () => computer.act(BOT, "Scroll down to the Sign in button")).then(() => null, (error) => error);

  assert.deepEqual(refusalOf(refused), { message: "Agree first.", notice: "Agree first.", ask });
});
