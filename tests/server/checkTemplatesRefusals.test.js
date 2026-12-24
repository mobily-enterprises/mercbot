import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { RESULTS_FILE } from "../../packages/bots/src/server/templateResults.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// `npm run check:templates` refuses, before it checks anything or writes a result, a template it doesn't have and an AI
// that refuses its key. It runs as a script in a folder of the test's own, whose .env holds stand-in keys (the script
// loads the .env of the folder it runs in, as a developer's holds theirs), with testServerEnv() and nothing else of this
// process. Every request it sends out is answered in its own process by a stand-in for the network (loaded with
// --import), which answers each provider as the test says and writes down where each request went: none leaves.
const SCRIPT = new URL("../../scripts/check-templates.mjs", import.meta.url).pathname;
const KEYS = ["AI_PREMIUM_PROVIDER=together", "AI_PREMIUM_API_KEY=stand-in-premium", "AI_ECONOMY_PROVIDER=deepinfra", "AI_ECONOMY_API_KEY=stand-in-economy"];

/** An OpenAI-style chat answer of "OK", as a provider that took the key gives. */
const OK_ANSWER = {
  id: "stand-in", object: "chat.completion", created: 1, model: "deepseek-ai/DeepSeek-V4.1-Flash",
  choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
};

/** The meter's warning for the check's own call to a kind of AI, done for no home (meter.js, untracked). */
const untrackedCall = (kind, provider, work) => "An AI call was made outside tracked work, so no home's usage records it. {\n" +
  `  event: 'ai_call_untracked',\n  caller: 'tests.template-check-ready',\n  kind: '${kind}',\n  provider: '${provider}',\n  work: '${work}'\n}\n`;

/**
 * Runs the check with `args` in a folder of its own, the providers named in `refusing` answering 401 and the rest "OK";
 * answers its status, standard error and the address of each request it sent.
 */
async function runCheck(context, args, { refusing = [] } = {}) {
  const root = await tempFolder(context, "check-templates-");
  writeFileSync(path.join(root, ".env"), `${KEYS.join("\n")}\n`);
  const sent = path.join(root, "sent.txt");
  const network = path.join(root, "network.mjs");
  writeFileSync(network, `import { appendFileSync } from "node:fs";
globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input);
  appendFileSync(${JSON.stringify(sent)}, url + "\\n");
  if (${JSON.stringify(refusing)}.some((host) => new URL(url).host === host)) {
    return Response.json({ error: { message: "Invalid API key." } }, { status: 401 });
  }
  return Response.json(${JSON.stringify(OK_ANSWER)});
};
`);
  const ran = spawnSync(process.execPath, ["--import", network, SCRIPT, ...args], { cwd: root, env: testServerEnv({ APP_ENV: "" }), encoding: "utf8" });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, sent: existsSync(sent) ? readFileSync(sent, "utf8").trim().split("\n") : [] };
}

test("the real check refuses templates it doesn't have, naming them, before it asks the AI anything, and writes nothing", async (context) => {
  const before = readFileSync(RESULTS_FILE, "utf8");
  const ran = await runCheck(context, ["plant-care", "no-such-bot", "nor-this-one"]);
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [2, "", "No template is called no-such-bot, nor-this-one. Nothing was checked.\n"]);
  assert.deepEqual(ran.sent, []);
  assert.equal(readFileSync(RESULTS_FILE, "utf8"), before);
});

test("the real check stops when the premium AI refuses its key, saying its status, before anything is checked, and writes nothing", async (context) => {
  const before = readFileSync(RESULTS_FILE, "utf8");
  const ran = await runCheck(context, ["plant-care"], { refusing: ["api.together.xyz"] });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [3, "", `${untrackedCall("premium", "together", "chat")}The premium AI didn't answer (status 401): check its provider and key. Nothing was checked.\n`]);
  assert.deepEqual(ran.sent, ["https://api.together.xyz/v1/chat/completions"]);
  assert.equal(readFileSync(RESULTS_FILE, "utf8"), before);
});

test("the real check stops when the economy AI refuses its key, once the premium one has answered, and writes nothing", async (context) => {
  const before = readFileSync(RESULTS_FILE, "utf8");
  const ran = await runCheck(context, ["plant-care"], { refusing: ["api.deepinfra.com"] });
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [3, "", `${untrackedCall("premium", "together", "chat")}${untrackedCall("economy", "deepinfra", "build")}The economy AI didn't answer (status 401): check its provider and key. Nothing was checked.\n`]);
  assert.deepEqual(ran.sent, ["https://api.together.xyz/v1/chat/completions", "https://api.deepinfra.com/v1/openai/chat/completions"]);
  assert.equal(readFileSync(RESULTS_FILE, "utf8"), before);
});
