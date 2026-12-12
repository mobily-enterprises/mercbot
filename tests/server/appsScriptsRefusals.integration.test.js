import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// What a script's records calls and the Logic tab's changes refuse, in words: sorting by a calculated field, a script
// the app hasn't got, and a records call the host doesn't serve.

test("scripts' refusals", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-scripts-refusals" });
  const { options, userId, workspaceId } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: userId, name: "Pat" };
  await registry.createTable(actor, {
    key: "deals",
    fields: [{ key: "title", type: "text", required: true }, { key: "amount", type: "money" }, { key: "total", type: "money", formula: "=amount * 2.0" }]
  }, options);
  await gate.create(home.ctx(actor), "deals", { title: "Acme", amount: 100 });
  await apps.createApp(actor, { name: "Sales" }, options);
  const saved = await scripts.save(actor, "sales", {
    key: "titles",
    kind: "action",
    summary: "Lists deals' titles",
    code: "async function main(input) { return { notify: (await records.list('deals', { sort: input.sort })).map((row) => row.title).join() } }",
    tests: [{ name: "titles", input: {}, records: { deals: [{ title: "A" }] }, expect: { notify: "A" } }]
  }, options);
  assert.deepEqual(saved.errors, []);
  await apps.publish(actor, "sales", {}, options);
  const app = await apps.find("sales", options);
  const press = (input) => scripts.runNamed("action", app.id, "titles", input, { kind: "button" }, null, options);

  await context.test("records.list sorted by a calculated field is refused, naming it", async () => {
    assert.deepEqual(await press({ sort: "-amount" }), { notify: "Acme" });
    await assert.rejects(press({ sort: "-total" }), {
      statusCode: 422,
      code: "apps_script_failed",
      message: "Something went wrong in “Lists deals' titles”: \"total\" is calculated, so records can't be sorted by it"
    });
  });

  await context.test("removing a script the app hasn't got is refused", async () => {
    await assert.rejects(scripts.remove(actor, "sales", "nope", options), { statusCode: 404, code: "apps_script_not_found", message: "No script \"nope\"." });
  });

  await context.test("switching off a script the app hasn't got is refused", async () => {
    await assert.rejects(scripts.setEnabled(actor, "sales", "nope", false, options), { statusCode: 404, code: "apps_script_not_found", message: "No script \"nope\"." });
  });

  await context.test("a records call the host doesn't serve is refused by name", async () => {
    // A screen's layer part asks the host as layerParts.js does, for a script row of its own.
    const ctx = { options, actor: { type: "script", id: "calendars", name: "Calendars" }, via: { kind: "screen", appId: app.id, screen: "main", script: "calendars" } };
    const row = { id: "calendars", kind: "action", appId: app.id, workspaceId, key: "calendars", summary: "Calendars" };
    await assert.rejects(scripts.layerFor("records", ctx, row)("purge", ["deals"]), { message: "records.purge isn't available here" });
  });
});
