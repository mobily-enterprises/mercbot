import assert from "node:assert/strict";
import test from "node:test";
import { buildRoutineTools } from "../../packages/bots/src/server/routineTools.js";

// A routine's tools (routineTools.js) tell the bot when it runs next, which it tells the person: a paused routine has no
// next run, as its event line says ("not scheduled").

/** The tools for Pat's bot in a chat, with one routine, `existing`, if given; every card is answered at once. */
function tools(existing = null) {
  const work = { routineNamed: async (_seat, name) => (existing && name === existing.name ? existing : null) };
  return buildRoutineTools({ work, call: {}, chatBotId: "4", userId: "7", attempt: async () => ({ status: "done" }), acknowledge: () => {} });
}

const daily = { name: "Digest", schedule: "Every day at 9:00 (Europe/London)", cron: "0 9 * * *", timezone: "Europe/London", instructions: "Sum up the day." };

test("a routine set up paused, or paused by a change, or changed while paused, is told to the bot as not running", async (context) => {
  // The clock its next run is counted from: Friday 11 December 2026, 10:00 in London.
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-11T10:00:00Z") });
  const made = await tools().createRoutine.execute({ acknowledgement: "Sure.", ...daily, paused: true });
  assert.equal(made.nextRun, "none: it's paused");
  const routine = { ...daily, madeBy: "7", enabled: true };
  assert.equal((await tools(routine).updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", running: false })).nextRun, "none: it's paused");
  const paused = { ...routine, enabled: false };
  assert.equal((await tools(paused).updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", instructions: "Shorter." })).nextRun, "none: it's paused");
  assert.equal((await tools(paused).updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", running: true })).nextRun,
    "Saturday 12 December at 09:00 GMT", "started, it runs next");
});

test("update_routine tells the bot it also pauses and resumes a routine, as people ask for it", () => {
  assert.equal(
    tools().updateRoutine.description,
    "Change one of your routines: rename it, reschedule it, change what it does, or pause or resume it. Leave out anything that stays the same."
  );
});
