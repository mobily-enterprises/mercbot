import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createMeter, refusalOf, refuseWork } from "../../packages/account/src/server/meter.js";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";
import { startStandInModel } from "../../tools/standInModel.mjs";

// Where this machine lacks Xvfb, x11vnc or Playwright's Chromium, each test skips naming what's missing, and the run
// that covers it is npm test on a machine set up as README's "Toolbox tests" says, which has all three.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, Toolbox tests)` : false;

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

/**
 * A bot's computer on a server of its own, its browser steps' model the stand-in, woken for no one's work: once for the
 * file, as the file loads, since no test changes it (none moves its page, and a refused call goes nowhere), so each test
 * pays for its own step alone; all released once the file's tests end. Each test records into a recorder and meter of its
 * own (`meteredFresh`), and reads the model's requests from where it started.
 */
async function wokenForNoOne() {
  const context = { after };
  const model = await startStandInModel();
  context.after(() => model.stop());
  const site = await standInSite(context);
  const meter = createMeter({ recorder: keptCalls() });
  const { server, stagehands } = await servers(context, { env: { APP_ENV: "test", AI_PREMIUM_PROVIDER: "together", MERCBOT_TEST_AI_URL: model.url } });
  const computer = server("first");
  // As the internal route ran a wake another server forwarded from no one's work (a person opening the computer's
  // screen): tracked, for no one.
  await meter.track({}, () => computer.browse(BOT, `${site}/login`));
  // What the wake itself sent the model, by kind.
  const wakeSent = model.requests.map((request) => request.kind);
  return { model, computer, stagehand: stagehands[0], wakeSent };
}

const woken = skip ? null : await wokenForNoOne();

/** The file's woken computer, with a recorder and meter of the test's own. */
function meteredFresh() {
  const recorder = keptCalls();
  return { ...woken, recorder, meter: createMeter({ recorder }) };
}

const ANNA = Object.freeze({ userId: "11", botId: BOT, workspaceId: "3" });

test("a browser step's model call is held for the home, person and bot whose step it is, not for whoever woke the computer", { skip }, async () => {
  const { model, recorder, meter, computer, wakeSent } = meteredFresh();
  const sent = model.requests.length;

  const step = await meter.track(ANNA, () => computer.act(BOT, "Scroll down to the Sign in button"));

  assert.equal(step.success, true, step.message);
  assert.deepEqual(recorder.calls.map(({ call }) => [call.workspaceId, call.userId, call.botId, call.work, call.kind, call.provider]), [
    ["3", "11", BOT, "browser", "premium", "together"]
  ]);
  assert.equal(recorder.calls[0].outcome.state, "done", "recorded once it answered");
  // The wake's requests and the step's: other tests' steps on the file's computer are theirs.
  assert.deepEqual([...wakeSent, ...model.requests.slice(sent).map((request) => request.kind)], ["premium"], "sent once, to the premium AI");
});

test("Stagehand asking its model with no step under way is refused, and nothing is sent or recorded", { skip }, async () => {
  const { model, recorder, stagehand } = meteredFresh();
  const sent = model.requests.length;

  await assert.rejects(stagehand.act("Click the Sign in button"), /no step under way on the computer, so nothing was sent/u);

  assert.deepEqual([recorder.calls.length, model.requests.length], [0, sent]);
});

// D-281: a step whose model call the meter refused fails with that refusal as the meter made it, through Stagehand's
// extension and back, so the bot's turn reads what it asks of whom.
test("a browser step whose model call is refused fails with that refusal, its ask kept", { skip }, async () => {
  const { recorder, meter, computer } = meteredFresh();
  const ask = { userId: "11", title: "Agree to how Mercbot uses AI", body: "Read how it uses AI, then agree.", actionLabel: "Review and agree", code: "ai_terms" };
  recorder.refusing = refuseWork("Agree first.", { code: "agree_first", ask });

  const refused = await meter.track(ANNA, () => computer.act(BOT, "Scroll down to the Sign in button")).then(() => null, (error) => error);

  assert.deepEqual(refusalOf(refused), { message: "Agree first.", notice: "Agree first.", ask });
});
