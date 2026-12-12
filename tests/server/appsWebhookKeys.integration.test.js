import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// The key an app's webhook call is recorded once by (D-213) comes from headers its sender chooses: Google's channel and
// message number, or a request or delivery id. However long they are, a call is recorded (never a failure of the
// server's own, which an address's limits don't count), each different call once and its repeat as a repeat.

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "webhook keys test secret" });

test("a call whose Google channel or delivery id is longer than a key holds is recorded once, and a different one beside it", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "webhook-keys" });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env: ENV });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: ENV, homeBots: async () => [], webhooks });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "pushes", fields: [{ key: "body", type: "longtext" }] }, options);
  await apps.createApp(owner, { name: "Hooks" }, options);
  const open = { key: "open", kind: "action", summary: "Opens the address", code: 'async function main() { return await webhooks.address("google", { table: "pushes" }) }', tests: [{ name: "opens", input: {}, webhooks: { address: "https://copy.test/api/hooks/1.x" }, expect: "https://copy.test/api/hooks/1.x" }] };
  assert.deepEqual((await scripts.save(owner, "hooks", open, options)).errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "hooks", {}, options);
  const appId = (await apps.find("hooks", options)).id;
  const token = (await scripts.runNamed("action", appId, "open", {}, { kind: "button" }, null, options)).split("/api/hooks/")[1];
  const receive = (headers, body) => webhooks.receive({ token, headers: { "content-type": "application/json", ...headers }, body });

  const channel = "c".repeat(300);
  const google = (number) => ({ "x-goog-channel-id": channel, "x-goog-message-number": number });
  assert.deepEqual(await receive(google("1"), { n: 1 }), { statusCode: 202, answer: { received: true } });
  assert.deepEqual(await receive(google("1"), { n: 1 }), { statusCode: 200, answer: { received: true, repeat: true } });
  assert.deepEqual(await receive(google("2"), { n: 2 }), { statusCode: 202, answer: { received: true } }, "another message of the channel");
  // Two ids alike in their first 190 characters are two calls.
  const delivery = "d".repeat(190);
  assert.deepEqual(await receive({ "x-request-id": `${delivery}-one` }, { n: 3 }), { statusCode: 202, answer: { received: true } });
  assert.deepEqual(await receive({ "x-request-id": `${delivery}-two` }, { n: 4 }), { statusCode: 202, answer: { received: true } });
  assert.deepEqual(await receive({ "x-request-id": `${delivery}-two` }, { n: 4 }), { statusCode: 200, answer: { received: true, repeat: true } });
  // A short one keeps the key it always had.
  assert.deepEqual(await receive({ "x-request-id": "r-1" }, { n: 5 }), { statusCode: 202, answer: { received: true } });

  const keys = (await knex("app_webhook_calls").select("dedupe_key").orderBy("id")).map((row) => row.dedupe_key);
  // The long ones by the sha256 of what their sender gave: the channel and message number, or the id.
  assert.deepEqual(keys, [
    "goog-sha256:33978631afbaff2139a9f9ce22f75d2cda10fd7d7a2a1bc4f521af6613183d24",
    "goog-sha256:cf40e7cb0facb3265725f87685cbb4245f928ff0711461d753959c80ec8155b6",
    "id-sha256:f846908b650e8fc190e416eef6411ce4574f4902f45d63fae2d45a4b20dff993",
    "id-sha256:1999713575d45feda291962f0fd666119ca079419dcd13c5a4e701677000efae",
    "id:r-1"
  ]);
  assert.deepEqual((await gate.read(home.ctx(owner), "pushes", { page: { size: 10, number: 1 } })).records.length, 5);
});
