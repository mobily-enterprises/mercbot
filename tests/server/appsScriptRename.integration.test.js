import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// A script renamed in the app's draft (the Builder's script_rename): saved under its new key as it was, every place the
// draft names it moved there (a screen's query, a button's runScript, a function's calls in formulas), and the old key
// taken away in the draft, live until the person publishes. Refused for a key already used or not a key, and for a
// script the app hasn't got.

const SET = 'async function main(input) { await records.update("gadgets", input.id, { in_use: input.on }); return {} }';
const LISTED = 'async function main() { return (await records.list("gadgets", { sort: "name" })).map((row) => ({ id: row.id, name: row.name, in_use: row.in_use === true })) }';
const PERCENT = "function main(value) { return String(value) + \"%\" }";
const FIXTURE = [{ id: "1", name: "cli", in_use: false }];

test("a script renamed in the draft, its references moved with it", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-script-rename" });
  const { options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), computer: () => null });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  await registry.createTable(owner, { key: "gadgets", fields: [{ key: "name", type: "text" }, { key: "in_use", type: "yesno" }] }, options);
  await apps.createApp(owner, { name: "Devices" }, options);
  for (const script of [
    { key: "toggle_device", kind: "action", summary: "Sets a device on or off", code: SET, tests: [{ name: "on", input: { id: "1", on: true }, records: { gadgets: FIXTURE }, expect: {} }] },
    { key: "account_devices", kind: "source", summary: "The devices", code: LISTED, tests: [{ name: "all", input: {}, records: { gadgets: FIXTURE }, expect: FIXTURE }] },
    { key: "pct", kind: "function", summary: "A percentage's words", code: PERCENT, settings: { params: ["value"] }, tests: [{ name: "40", input: [40], expect: "40%" }] }
  ]) assert.deepEqual((await scripts.save(owner, "devices", script, options)).errors, []);
  const flip = (on) => [{ runScript: { script: "toggle_device", input: { id: "=row.id", on } } }];
  const definition = {
    home: "devices",
    screens: {
      devices: {
        data: { gadgets: { script: "account_devices" } },
        content: [
          { type: "text", value: "=pct(40)" },
          { type: "list", rows: "=data.gadgets", title: "=row.name", empty: "No devices yet.", trailing: { switch: { checked: "=row.in_use", label: "In use", do: flip("=row.in_use != true"), undo: flip("=row.in_use") } } }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(owner, "devices", definition, "Devices", options)).errors, []);
  const draft = async () => (await apps.get("devices", { version: "draft" }, options)).definition;
  // The draft's scripts: those it hasn't taken away.
  const keys = async () => (await scripts.list("devices", {}, options)).scripts.filter((script) => script.draft !== "removed").map((script) => script.key).sort();

  assert.deepEqual(await scripts.rename(owner, "devices", "toggle_device", "set_device", options), { renamed: { from: "toggle_device", to: "set_device" } });
  assert.deepEqual(await scripts.rename(owner, "devices", "account_devices", "device_list", options), { renamed: { from: "account_devices", to: "device_list" } });
  assert.deepEqual(await scripts.rename(owner, "devices", "pct", "percent", options), { renamed: { from: "pct", to: "percent" } });
  const [moved, after] = [await draft(), await keys()];
  const [text, list] = moved.screens.devices.content;
  assert.deepEqual(
    [after, moved.screens.devices.data.gadgets.script, list.trailing.switch.do[0].runScript.script, list.trailing.switch.undo[0].runScript.script, text.value],
    [["device_list", "percent", "set_device"], "device_list", "set_device", "set_device", "=percent(40)"]
  );

  await assert.rejects(scripts.rename(owner, "devices", "set_device", "device_list", options), { statusCode: 409, code: "apps_script_key_taken" });
  await assert.rejects(scripts.rename(owner, "devices", "set_device", "Set Device", options), { statusCode: 400, code: "apps_script_key_invalid" });
  await assert.rejects(scripts.rename(owner, "devices", "toggle_device", "other", options), { statusCode: 404, code: "apps_script_not_found" });
});
