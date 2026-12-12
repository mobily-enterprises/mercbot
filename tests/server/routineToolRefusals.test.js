import assert from "node:assert/strict";
import test from "node:test";
import { buildRoutineTools } from "../../packages/bots/src/server/routineTools.js";

// The routine tools' refusals (routineTools.js) come before anything is said or asked: no acknowledgement is posted and
// no card is made for a schedule a routine can't have, a routine that isn't there, or one the asker may not change.

/** Pat's (person 7) tools in a chat with `existing`, if given; what was acknowledged, and each action attempted. */
function tools(existing = null) {
  const said = [];
  const attempted = [];
  const looked = [];
  const work = {
    routineNamed: async (_seat, name) => {
      looked.push(name);
      return existing && name === existing.name ? existing : null;
    }
  };
  const built = buildRoutineTools({
    work,
    call: {},
    chatBotId: "4",
    userId: "7",
    attempt: async (actionId, args) => {
      attempted.push([actionId, args]);
      return { status: "done" };
    },
    acknowledge: async (text) => {
      said.push(text);
    }
  });
  return { ...built, said, attempted, looked };
}

const DAILY = { name: "Digest", schedule: "Every day at 9:00 (Europe/London)", cron: "0 9 * * *", timezone: "Europe/London", instructions: "Sum up the day." };

test("create_routine with a schedule a routine can't have is refused before anything is said or asked", async () => {
  const made = tools();
  assert.deepEqual(await made.createRoutine.execute({ acknowledgement: "Sure.", ...DAILY, cron: "0 9 * *" }), {
    error: "The cron pattern needs exactly five fields: minute hour day month weekday."
  });
  assert.deepEqual(await made.createRoutine.execute({ acknowledgement: "Sure.", ...DAILY, cron: "*/5 * * * *" }), {
    error: "Routines can run at most every 10 minutes."
  });
  assert.deepEqual([made.said, made.attempted, made.looked], [[], [], []]);
});

test("update_routine for a routine that isn't there is refused before anything is said or asked", async () => {
  const made = tools({ ...DAILY, madeBy: "7", enabled: true });
  assert.deepEqual(await made.updateRoutine.execute({ acknowledgement: "Sure.", routine: "Weekly digest", instructions: "Shorter." }), {
    error: "There's no routine called \"Weekly digest\"."
  });
  assert.deepEqual([made.said, made.attempted], [[], []]);
});

test("update_routine of a routine someone else set up is refused before anything is said or asked", async () => {
  const made = tools({ ...DAILY, madeBy: "8", enabled: true });
  assert.deepEqual(await made.updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", instructions: "Shorter." }), {
    error: "Only the person who set up \"Digest\" can resume or change it: it runs as them. Anyone in this chat can pause it."
  });
  assert.deepEqual([made.said, made.attempted], [[], []]);
});

test("update_routine to a schedule a routine can't have is refused before anything is said or asked", async () => {
  const made = tools({ ...DAILY, madeBy: "7", enabled: true });
  assert.deepEqual(await made.updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", cron: "*/5 * * * *" }), {
    error: "Routines can run at most every 10 minutes."
  });
  assert.deepEqual(await made.updateRoutine.execute({ acknowledgement: "Sure.", routine: "Digest", timezone: "Mars/Olympus" }), {
    error: "\"Mars/Olympus\" isn't a time zone name like Europe/London or UTC."
  });
  assert.deepEqual([made.said, made.attempted], [[], []]);
});
