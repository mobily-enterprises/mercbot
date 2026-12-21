import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A connected app's answer to a script (D-136) is at most 1 MB (scriptConnected.js MAX_BYTES): a bigger one is refused,
// telling the script to ask for less.

const MAX_BYTES = 1024 * 1024;

test("a connected account's answer over 1 MB is refused, telling the script to ask for less", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-connected-size" });
  const { knex, options, userId } = home;
  // The bots' shared layer's stand-in: Gmail answers a search with a text whose JSON is 1 MB and 1 byte (its quotes
  // included), as the real call answers it.
  const asked = [];
  const connected = {
    async run(_call, request, mode) {
      asked.push({ app: request.app, action: request.action, mode });
      return "x".repeat(MAX_BYTES - 1);
    }
  };
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), connected: () => connected });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: userId, name: "Pat" };
  await apps.createApp(actor, { name: "Inbox" }, options);
  const app = await apps.find("inbox", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["gmail"]) });
  const saved = await scripts.save(actor, "inbox", {
    key: "search",
    kind: "action",
    summary: "Searches Gmail",
    code: "async function main() { const found = await connected.run('gmail', 'search_email', { query: 'invoices' }); return { notify: 'Found ' + found.length } }",
    tests: [{ name: "finds", input: {}, connected: { "gmail.search_email": "abc" }, expect: { notify: "Found 3" } }]
  }, options);
  assert.deepEqual(saved.errors, []);
  await apps.publish(actor, "inbox", {}, options);

  assert.equal(Buffer.byteLength(JSON.stringify(await connected.run(null, {}, ""))), MAX_BYTES + 1);
  asked.length = 0;
  await assert.rejects(scripts.runNamed("action", app.id, "search", {}, { kind: "button" }, null, options), {
    statusCode: 422,
    code: "apps_script_failed",
    message: "Something went wrong in “Searches Gmail”: gmail's answer is over 1 MB: ask for less (a narrower search, fewer items)"
  });
  assert.deepEqual(asked, [{ app: "gmail", action: "search_email", mode: "button" }], "the app was asked once");
});
