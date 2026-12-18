import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// Scripts saved together (a template's install or update, scripts.saveAll) have their tests run side by side in the
// script pool (D-35, amended 2026-12-18), which runs as many as it has workers and queues the rest; each script's answer
// stays in the order they were given, a failing one refused as when they ran in turn.

/** A pool standing in for the script pool: each run answers its input after `input.ticks` turns, the most in flight kept. */
function countingPool() {
  const seen = { inFlight: 0, most: 0 };
  return {
    seen,
    run: async ({ input }) => {
      seen.inFlight += 1;
      seen.most = Math.max(seen.most, seen.inFlight);
      for (let tick = 0; tick < input.ticks; tick += 1) await new Promise((resolve) => setImmediate(resolve));
      seen.inFlight -= 1;
      return { value: input.answer, logs: [] };
    },
    close: async () => {}
  };
}

test("saving 3 scripts together runs their tests in the pool at once, each answered in the order given", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-script-save-together" });
  const { options, userId } = home;
  const pool = countingPool();
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), pool });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: String(userId), name: "Pat" };
  await apps.createApp(actor, { name: "Echoes" }, options);
  // The first script's test finishes last; the second's fails.
  const echo = (key, ticks, expect) => ({
    key, kind: "action", summary: `Echoes ${key}`, code: "async function main(input) { return input.answer }",
    tests: [{ name: "echoes", input: { ticks, answer: key }, expect }]
  });
  const answers = await scripts.saveAll(actor, "echoes", [echo("first", 3, "first"), echo("second", 2, "nope"), echo("third", 1, "third")], options);
  assert.equal(pool.seen.most, 3);
  assert.deepEqual(answers.map(({ errors, script }) => [script?.key ?? null, errors]), [
    ["first", []],
    [null, [{ path: "tests", message: "1 of 1 tests failed; nothing was saved." }]],
    ["third", []]
  ]);
});
