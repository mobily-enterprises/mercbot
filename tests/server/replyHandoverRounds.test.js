import assert from "node:assert/strict";
import test from "node:test";
import { createReplyHandover } from "../../packages/bots/src/server/replyHandover.js";
import { HAND_OVER_MS } from "../../packages/bots/src/server/runLease.js";
import { moduleClock } from "../support/moduleClock.mjs";

// A stopping server hands its person's replies over in rounds (replyHandover.js handOverReplies, D-19): a reply that
// starts while it hands over is handed over in a further round, and the rounds end once one hands nothing over, as when
// a reply is stuck in a tool's call that doesn't end; that reply keeps its run, which lapses once the server has gone.

/** Turns of the event loop, for what the hand-over starts to settle. */
async function turns(count = 20) {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * The hand-over of a server whose replies are stand-ins at the edge: each, as holdRun keeps it, stops at its next step
 * when its server hands it over, and then ends (`onStop` runs then), unless it is `stuck`; its run's release is kept in
 * `released`, and what the other servers are told in `told`.
 */
function server() {
  const released = [];
  const told = [];
  const notices = {
    publish: async (...args) => {
      told.push(args);
    },
    subscribe: () => () => {}
  };
  const replyOnRun = (seat, input, _call, _held, _present, handing) => new Promise((resolve) => {
    handing.keep = {
      handOver: () => {
        if (!input.stuck) resolve();
        input.onStop?.();
      }
    };
    handing.own = {
      handOver: async () => {
        released.push(seat.name);
        return true;
      }
    };
  });
  const handover = createReplyHandover({ notices, replyOnRun });
  return { handover, released, told };
}

test("a reply that starts while its server hands replies over is handed over in a further round", async () => {
  const { handover, released, told } = server();
  // A reply that starts as the first one is stopped: after the first round took its replies.
  const onStop = () => handover.runReply({ name: "Late" }, {}, {});
  handover.runReply({ name: "First" }, { onStop }, {});
  handover.runReply({ name: "Second" }, {}, {});

  assert.equal(await handover.handOverReplies(), 3);
  assert.deepEqual(released, ["First", "Second", "Late"]);
  assert.deepEqual(told, [["replies", "all", {}]], "the other servers are told once");
});

test("a reply that doesn't stop in time ends the hand-over's rounds and keeps its run", async (context) => {
  // How long a round waits for its replies to stop (HAND_OVER_MS) passes on a clock the test moves.
  const clock = moduleClock(context, "bots/src/server/backgroundWork.js");
  const { handover, released, told } = server();
  handover.runReply({ name: "Stuck" }, { stuck: true }, {});

  let result = null;
  handover.handOverReplies().then((handed) => {
    result = { handed };
  });
  assert.deepEqual(await clock.passTimeout(HAND_OVER_MS), [], "the round waited its whole time");
  await turns();
  assert.deepEqual(result, { handed: 0 }, "the rounds ended after the one that handed nothing over");
  assert.equal(clock.timeouts(), 0, "no further round waits");
  assert.deepEqual(released, [], "the stuck reply keeps its run");
  assert.deepEqual(told, [], "nothing handed over, so nobody is told");
});
