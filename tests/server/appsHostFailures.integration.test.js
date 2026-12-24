import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { refused } from "../../packages/apps/src/server/hostRefusal.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A script's host calls hand it a refusal in its words, and any other failure as one fixed sentence, whatever group the
// call is of (D-140, amended 2026-12-23): a socket's, a program's or the server's own error never reaches the script,
// which may write it on a record every member reads; the server's log keeps it. The web and the computer are stand-ins
// here, failing as each test says.

const ADDRESS = "https://api.example.com/rates";
const FIXED = "the server couldn't do this just now, so try again later";
const MAIN = Object.freeze({ id: "41", name: "Main", color: "#1E86FC", shape: "cloud", archivedAt: null });

test("a host call failing on the server's side tells the script one fixed sentence, and a refusal its words", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-host-failures" });
  const { options } = home;
  let failing = null;
  const fail = async () => {
    throw failing;
  };
  const web = { fetch: fail, list: async () => [], set: async () => [] };
  const programs = { available: () => true, run: fail };
  const directory = { findBot: async () => null, liveMainBot: async () => MAIN };
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), directory, computer: () => programs, web });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await apps.createApp(owner, { name: "Rates" }, options);
  const fetches = {
    key: "fetch_rates", kind: "action", summary: "Reads the rates",
    code: `async function main() { return (await web.fetch("${ADDRESS}")).json; }`,
    tests: [{ name: "reads", input: {}, web: { [ADDRESS]: { rate: 1 } }, expect: { rate: 1 } }]
  };
  const runs = {
    key: "run_count", kind: "action", summary: "Counts on the computer",
    code: "async function main() { return (await computer.run({ command: \"true\" })).exitCode; }",
    tests: [{ name: "runs", input: {}, computer: { run: { exitCode: 0 } }, expect: 0 }]
  };
  for (const script of [fetches, runs]) assert.deepEqual((await scripts.save(owner, "rates", script, options)).errors, [], script.key);
  assert.deepEqual((await apps.saveDraft(owner, "rates", { home: "main", screens: { main: { content: [{ type: "text", value: "Rates" }] } } }, "", options)).errors ?? [], []);
  await apps.publish(owner, "rates", {}, options);
  const app = await apps.find("rates", options);
  const press = (key) => scripts.runNamed("action", app.id, key, {}, { kind: "button" }, null, options);
  const failed = (summary, words) => ({ statusCode: 422, code: "apps_script_failed", message: `Something went wrong in “${summary}”: ${words}` });
  const warned = context.mock.method(console, "warn", () => {});

  await context.test("a socket's error on web.fetch and a program's on computer.run reach the script as the fixed sentence", async () => {
    failing = new Error("connect ECONNREFUSED 10.0.4.7:443 (via /var/lib/mercbot/proxy.sock)");
    await assert.rejects(press("fetch_rates"), failed("Reads the rates", FIXED));
    failing = new Error("spawn /srv/toolbox/bin/runsc ENOENT (sandbox /var/lib/mercbot/scratch/box-x1)");
    await assert.rejects(press("run_count"), failed("Counts on the computer", FIXED));
    const logged = warned.mock.calls.map((call) => [call.arguments[0], String(call.arguments[1]?.message)]);
    assert.deepEqual(logged.slice(-2), [
      ["An app script's web.fetch failed:", "connect ECONNREFUSED 10.0.4.7:443 (via /var/lib/mercbot/proxy.sock)"],
      ["An app script's computer.run failed:", "spawn /srv/toolbox/bin/runsc ENOENT (sandbox /var/lib/mercbot/scratch/box-x1)"]
    ], "the server's log keeps each error");
  });

  await context.test("a host's refusal in words reaches the script as it is", async () => {
    failing = refused("the address didn't answer within 10 seconds");
    await assert.rejects(press("fetch_rates"), failed("Reads the rates", "the address didn't answer within 10 seconds"));
  });
});
