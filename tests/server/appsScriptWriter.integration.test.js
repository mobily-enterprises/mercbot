import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { writeScript } from "../../packages/bots/src/server/scriptWriter.js";

// The Builder's coding loop (D-35): it keeps going while tests fail, saves only a passing script,
// stops after five rounds or 90 seconds, and keeps every round for the Logic tab.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("the Builder's coding loop", async (context) => {
  // The Builder's turn calls in the home with its person's options (`call`); stopping the features closes the
  // scripts' pool.
  const { knex, apps: capability, userId, workspaceId, options: call } = await appsHome(context, { slug: "apps-writer" });
  const { registry, apps, scripts } = capability;
  const actor = { type: "bot", id: "1", name: "Builder" };
  await registry.createTable({ type: "person", id: userId, name: "Pat" }, { key: "leads", fields: [{ key: "name", type: "text", required: true }, { key: "score", type: "number" }] }, call);
  await apps.createApp(actor, { name: "Leads" }, call);
  const base = { scripts, registry, call, actor, app: "leads", key: "grade", kind: "function", settings: { params: ["score"] }, job: "A for 90 and up, B for 70 and up, else C." };
  const tests = [{ name: "A", input: [95], expect: "A" }, { name: "B", input: [70], expect: "B" }, { name: "C", input: [10], expect: "C" }];

  // Round 1 is wrong at the boundary; round 2 sees the failure and fixes it.
  const prompts = [];
  await context.test("the loop sends the failures back to the model and saves the script once its tests pass", async () => {
    const fixing = async (prompt) => {
      prompts.push(prompt);
      return prompts.length === 1
        ? { summary: "Grades a score", code: "function main(score) { return score > 90 ? 'A' : score > 70 ? 'B' : 'C' }", tests }
        : { summary: "Grades a score", code: "function main(score) { return score >= 90 ? 'A' : score >= 70 ? 'B' : 'C' }", tests };
    };
    const fixed = await writeScript({ ...base, model: fixing });
    assert.equal(fixed.status, "saved");
    assert.equal(fixed.rounds, 2);
    assert.match(prompts[1], /It failed:.*"name":"B".*"got":"C"/su, "the failures went back to the model");
    const rounds = await knex("app_script_rounds").where({ workspace_id: workspaceId, script_key: "grade" }).orderBy("id");
    assert.deepEqual(rounds.map((round) => [round.round, round.passed, round.failed]), [[1, 2, 1], [2, 3, 0]]);
  });
  await context.test("a function's prompt shows the tables' fields by type, never records, and no connected apps", async () => {
    assert.match(prompts[0], /leads: name \(text\), score \(number\)/u, "the model sees table names and types, never records");
    assert.doesNotMatch(prompts[0], /connected apps/iu, "a formula function never calls connected apps");
  });

  const buttonPrompts = [];
  await context.test("a button's prompt says which connected apps and bots it may use", async () => {
    // A button's script is told which connected apps it may call (D-136): here none, since no owner allowed any.
    await writeScript({ ...base, key: "notify_lead", kind: "action", settings: {}, model: async (prompt) => {
      buttonPrompts.push(prompt);
      return { summary: "Says hi", code: "async function main() { return { notify: 'Hi' } }", tests: [{ name: "hi", input: {}, expect: { notify: "Hi" } }] };
    } });
    assert.match(buttonPrompts[0], /This app may use no connected apps \(its owners and admins allow them in its Logic tab\)/u);
    assert.match(buttonPrompts[0], /This app may not use bots and pictures/u);
  });
  await context.test("a job's prompt says what the app may send by itself, and a button's doesn't", async () => {
    // A job's prompt says what the app may send by itself (D-137): here nothing yet, as no owner switched it on.
    const jobPrompts = [];
    await writeScript({ ...base, key: "remind", kind: "job", settings: { every: "day", at: "08:00" }, model: async (prompt) => {
      jobPrompts.push(prompt);
      return { summary: "Reminds", code: "async function main() { return 1 }", tests: [{ name: "one", input: {}, expect: 1 }] };
    } });
    assert.match(jobPrompts[0], /This app may not notify members yet and may not send email yet: a home owner or admin switches it on/u);
    assert.doesNotMatch(buttonPrompts[0], /notify members/u, "a button's prompt doesn't");
  });

  await context.test("a model that never gets it right stops after five rounds, saving nothing, with the last failures", async () => {
    // A model that never gets it right: five rounds, nothing saved, the last failures returned.
    let calls = 0;
    const stubborn = async () => {
      calls += 1;
      return { summary: "Wrong", code: "function main() { return 'Z' }", tests };
    };
    const failedRun = await writeScript({ ...base, key: "never", model: stubborn });
    assert.deepEqual([failedRun.status, failedRun.rounds, calls], ["not saved", 5, 5]);
    assert.deepEqual(failedRun.failures.map(({ name, got }) => [name, got]), [["A", "Z"], ["B", "Z"], ["C", "Z"]]);
    assert.equal(await knex("app_scripts").where({ workspace_id: workspaceId, key: "never" }).first(), undefined);
  });
  await context.test("an unusable answer counts as a failed round, not a crash", async () => {
    // Unusable answers count as failed rounds, not crashes.
    const garbled = await writeScript({ ...base, key: "garbled", model: async () => {
      throw new SyntaxError("Unexpected token");
    } });
    assert.deepEqual([garbled.status, garbled.rounds, garbled.failures], ["not saved", 5, [{ error: "the model's answer wasn't usable JSON: Unexpected token" }]]);
  });

  await context.test("a model call that fails stops the loop after that round, saying the model failed and that it stopped, not that it wrote bad JSON", async () => {
    let calls = 0;
    const down = await writeScript({ ...base, key: "down", model: async () => {
      calls += 1;
      throw new Error("The AI service didn't answer.");
    } });
    assert.deepEqual([down.status, down.rounds, calls, down.failures], ["not saved", 1, 1, [{ error: "the model couldn't answer: The AI service didn't answer. Stopped after this round, as another would fail the same way: try script_write again later." }]]);
    const rounds = await knex("app_script_rounds").where({ workspace_id: workspaceId, script_key: "down" }).orderBy("id");
    assert.deepEqual(rounds.map((round) => [round.round, round.passed, round.failed]), [[1, 0, 1]]);
  });

  await context.test("past 90 seconds the loop stops between rounds", async () => {
    // Past 90 seconds it stops between rounds.
    let clock = 0;
    const slow = async () => {
      clock += 50000;
      return { summary: "Wrong", code: "function main() { return 'Z' }", tests };
    };
    const capped = await writeScript({ ...base, key: "slow", model: slow, now: () => clock });
    assert.equal(capped.rounds, 2);
    assert.deepEqual(capped.failures.at(-1), { error: "stopped: the 90-second limit for writing a script was reached" });
  });
});
