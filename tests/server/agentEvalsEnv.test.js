import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The developer's agent evals (scripts/agent-evals-dsh.mjs) run an outside agent, the case's setup and the judge on the
// files that agent wrote: none of them gets the developer's own environment, where the database's password and every
// other key live, only what running needs and the one model key the agent uses.
test("the agent evals give the agent, a case's setup and its judge only the environment running them needs", () => {
  const script = readFileSync("scripts/agent-evals-dsh.mjs", "utf8");
  assert.doesNotMatch(script, /\.\.\.process\.env/u);
  const spawns = [...script.matchAll(/spawnSync\(/gu)].length;
  assert.equal(spawns, 4, "the setup, the agent and the judge's two ways");
  assert.equal([...script.matchAll(/env: caseEnv\(/gu)].length, spawns, "each spawn names its environment");
  assert.match(script, /^const caseEnv = \(extra = \{\}\) => \(\{ PATH: process\.env\.PATH, HOME: process\.env\.HOME, LANG: "C\.UTF-8", \.\.\.extra \}\);$/mu);
});
