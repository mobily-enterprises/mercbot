import assert from "node:assert/strict";
import test from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { FilesFeature } from "../../packages/files/src/server/FilesFeature.js";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A server shutting down (D-19) stops its sweeps of the moves of homes' files (D-80) and of the media checks (D-90)
// only once the look each has in progress has ended, so no look reads a database that is closing; the files feature's
// shutdown waits for both.

/** A promise held until `release()`, and one that answers once something asked for it. */
function held() {
  let release;
  let asked;
  const gate = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { asked = resolve; });
  return { gate, reached, release, asked };
}

/** Whether `promise` has settled after a few turns of the event loop (no time passes on any clock). */
async function settledSoon(promise) {
  let settled = false;
  promise.then(() => { settled = true; });
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

test("media checks' stop answers only once the sweep's look in progress has ended", async () => {
  const look = held();
  const mediaChecks = {
    aggregate: async () => {
      look.asked();
      await look.gate;
      return [{ first: null }];
    }
  };
  const checker = { check: async () => ({ verdict: "allow" }), checkText: async () => ({ verdict: "allow" }) };
  const media = createMediaChecks({ guard: createMediaGuard(checker), mediaChecks, systemContext: () => ({}), store: null, records: null, notices: null });
  media.startSweeping();
  await look.reached;
  const stopped = Promise.resolve(media.stop());
  assert.equal(await settledSoon(stopped), false, "stopped while the look was still reading");
  look.release();
  await stopped;
});

test("stopping the moves of homes' files answers only once the sweep's look in progress has ended", async () => {
  const look = held();
  const fileStorage = {
    aggregate: async () => {
      look.asked();
      await look.gate;
      return [{ first: null }];
    }
  };
  const moves = createFileMoves({ fileStorage, systemContext: () => ({}), env: {}, store: null, mounts: null, drive: null, runs: null, sealed: sealedValuesFor({}) });
  moves.startSweeping();
  await look.reached;
  const stopped = Promise.resolve(moves.stopAll());
  assert.equal(await settledSoon(stopped), false, "stopped while the look was still reading");
  look.release();
  await stopped;
});

/** The files feature's shutdown with stand-ins for what it stops: the moves' and media checks' stops answer as given. */
function shutdownWith({ stopMoves, stopMedia }) {
  const done = async () => {};
  const files = {
    moves: { stopAll: stopMoves },
    media: { stop: stopMedia },
    storage: { drain: done },
    programs: { drain: done },
    shell: { drain: done },
    mounts: { closeAll: done },
    volume: { kind: "folder" }
  };
  return FilesFeature.shutdown({}, { outputs: { files } });
}

test("the files feature's shutdown waits for the sweep of the moves of homes' files to stop", async () => {
  const moving = held();
  const shutdown = shutdownWith({ stopMoves: () => moving.gate, stopMedia: async () => {} });
  assert.equal(await settledSoon(shutdown), false, "shut down while the moves' sweep was still looking");
  moving.release();
  await shutdown;
});

test("the files feature's shutdown waits for the media checks' sweep to stop", async () => {
  const checking = held();
  const shutdown = shutdownWith({ stopMoves: async () => {}, stopMedia: () => checking.gate });
  assert.equal(await settledSoon(shutdown), false, "shut down while the media checks' sweep was still looking");
  checking.release();
  await shutdown;
});
