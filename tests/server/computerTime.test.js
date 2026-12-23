import assert from "node:assert/strict";
import test from "node:test";
import { startRecorded } from "../../packages/computer/src/server/computerStarts.js";
import { TIME_REFUSED, createComputerTime } from "../../packages/computer/src/server/computerTime.js";
import { refuseWork } from "../../packages/account/src/server/meter.js";

// A bot's computer is recorded for the time it's awake (D-73): a first block opened as it starts, the next before each
// runs out while it's awake, each renewal recording the seconds since the last record, and the rest once it sleeps; one
// that couldn't start counts nothing (D-206), and one whose next block isn't allowed goes to sleep.

const BLOCK_SECONDS = 600;

/** Computers' time kept as "<computer> <what>", with the clock the test moves and the blocks it refuses. */
function keptTime(context) {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const kept = { at: 0, events: [], slept: [], refuse: new Set(), refuseStart: null };
  kept.time = createComputerTime({
    start: async (computerId) => {
      if (kept.refuseStart) throw kept.refuseStart;
      kept.events.push(`${computerId} opened`);
      return {
        blockSeconds: BLOCK_SECONDS,
        renew: async (seconds) => {
          if (kept.failRenew) throw new Error("The database is unreachable.");
          kept.events.push(`${computerId} renewed, ${seconds} s`);
          return !kept.refuse.has(computerId);
        },
        settle: async (seconds) => kept.events.push(`${computerId} ${seconds} s`),
        release: async () => kept.events.push(`${computerId} let go`)
      };
    },
    sleep: async (computerId, why) => {
      kept.slept.push([computerId, why]);
      kept.time.changed(computerId, "asleep");
    },
    now: () => kept.at
  });
  /** Moves the clock and the computers' block timers on. */
  kept.pass = async (seconds) => {
    kept.at += seconds * 1000;
    context.mock.timers.tick(seconds * 1000);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return kept;
}

test("a computer's time is recorded as each block renews, the seconds since the last record, and the rest when it sleeps", async (context) => {
  const kept = keptTime(context);
  const { time } = kept;
  await time.withTime("1", async () => time.changed("1", "waking"));
  time.changed("1", "awake");
  await kept.pass(BLOCK_SECONDS);
  await kept.pass(BLOCK_SECONDS);
  await kept.pass(150);
  time.changed("1", "asleep");
  assert.deepEqual(kept.events, ["1 opened", "1 renewed, 600 s", "1 renewed, 600 s", "1 150 s"], "1350 seconds awake, over three blocks");
  await kept.pass(BLOCK_SECONDS);
  time.changed("1", "asleep");
  assert.equal(kept.events.length, 4, "an asleep computer is neither renewed nor recorded again");
});

test("a computer whose next block isn't allowed goes to sleep, saying so, and is recorded the time it was awake", async (context) => {
  const kept = keptTime(context);
  await kept.time.withTime("2", async () => {});
  kept.refuse.add("2");
  await kept.pass(BLOCK_SECONDS);
  assert.deepEqual(kept.slept, [["2", TIME_REFUSED]]);
  assert.deepEqual(kept.events, ["2 opened", "2 renewed, 600 s", "2 0 s"], "its block recorded as it renewed, nothing after");
});

// The sleep's reason is what the chat's computer shows: who refused the time, and what the person can do.
test("a computer put to sleep for want of time says who refused it and what to do", () => {
  assert.equal(TIME_REFUSED, "It went to sleep because your copy of Mercbot allowed it no more time. Wake it to try again, or ask whoever runs your copy about its limits.");
});

test("a block whose renewal couldn't be recorded is still owed, and recorded when the computer sleeps", async (context) => {
  const kept = keptTime(context);
  await kept.time.withTime("3", async () => {});
  kept.failRenew = true;
  await kept.pass(BLOCK_SECONDS);
  assert.deepEqual(kept.slept, [["3", TIME_REFUSED]]);
  assert.deepEqual(kept.events, ["3 opened", "3 600 s"]);
});

test("a server that stops records each awake computer's seconds since its last renewal", async (context) => {
  const kept = keptTime(context);
  await kept.time.withTime("4", async () => {});
  await kept.pass(BLOCK_SECONDS);
  await kept.pass(45);
  await kept.time.stop();
  assert.deepEqual(kept.events, ["4 opened", "4 renewed, 600 s", "4 45 s"]);
});

test("a computer that couldn't start has its first block let go, uncounted, and refused work doesn't start it", async (context) => {
  const kept = keptTime(context);
  await assert.rejects(kept.time.withTime("1", async () => {
    throw new Error("All 3 computers are in use right now. Try again in a moment.");
  }), /in use/u);
  assert.deepEqual(kept.events, ["1 opened", "1 let go"], "its first block is let go, never recorded as 0 seconds");
  await kept.pass(BLOCK_SECONDS);
  assert.equal(kept.events.length, 2, "and it isn't kept as awake");

  kept.refuseStart = refuseWork("This home's work is paused.", { code: "work_paused" });
  await assert.rejects(kept.time.withTime("2", async () => assert.fail("it doesn't start")), (error) => error.code === "work_paused");
});

test("a start stopped while its step runs lets its block go and records no time when the step still finishes", async (context) => {
  const kept = keptTime(context);
  const computer = { computerId: "5" };
  let stepEnds = null;
  const starting = startRecorded(computer, {
    starts: { begin: async () => ({ phase: async () => {}, end: async () => {} }) },
    cold: false,
    withTime: kept.time.withTime,
    // Its step under way finishes after the start was stopped, as one past its last phase check does.
    start: () => new Promise((resolve) => (stepEnds = resolve)),
    teardown: async () => {},
    setState: (_computer, state) => kept.time.changed("5", state)
  }).catch((error) => error);
  await new Promise((resolve) => setImmediate(resolve));
  computer.run.stop(Object.assign(new Error("Its chat was deleted."), { abandoned: true }));
  assert.equal((await starting).message, "Its chat was deleted.");
  stepEnds();
  await computer.launching;
  await kept.pass(BLOCK_SECONDS * 2);
  assert.deepEqual(kept.events, ["5 opened", "5 let go"], "its block let go, never renewed or recorded");
});
