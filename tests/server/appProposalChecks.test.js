import assert from "node:assert/strict";
import test, { after } from "node:test";
import { templateProblems } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { BUNDLED_TEMPLATES } from "../../packages/apps/src/server/templates.js";

// An app proposed to BotApps is checked as the repository's commit checks it (appCatalogue.js templateProblems): each
// problem says where it is and what's wrong, in words. Its scripts' tests run in the sandbox, as saving runs them.
const pool = createScriptPool({ warm: 1, size: 1 });
after(() => pool.close());
const scriptChecks = createScriptChecks({ pool, ready: null });
const shopping = () => structuredClone(BUNDLED_TEMPLATES.find((template) => template.key === "shopping_list"));

test("a bundled app, its bots in the library, has no problems", async () => {
  assert.deepEqual(await templateProblems(shopping(), scriptChecks, { libraryBots: new Set(["weekly-meal-planner"]) }), []);
});

test("a script whose test fails is a problem naming the script and its test", async () => {
  const template = shopping();
  template.scripts.find((script) => script.key === "add").tests[0].expect = { notify: "Added Milk (3 cartons)." };
  assert.deepEqual(await templateProblems(template, scriptChecks), [{ where: "script add", message: 'its test "a known item, with how many" failed' }]);
});

test("a screen the save check refuses is a problem at its place in the app", async () => {
  const template = shopping();
  template.definition.home = "nowhere";
  assert.deepEqual(await templateProblems(template, scriptChecks), [
    { where: "home", message: '"nowhere" must name one of the screens: list, run, kitchen, shop, items, item, shops, shop_page, units, setup.' }
  ]);
});

test("a key that isn't an app's is a problem with the app", async () => {
  assert.deepEqual(await templateProblems({ ...shopping(), key: "Shopping-List" }, scriptChecks), [
    { where: "the app", message: "an app has a key (a–z, 0–9 and _), a name, a definition and its tables" }
  ]);
});

test("a bot not in the given library is a problem naming the bot", async () => {
  const problem = { where: "the app", message: 'its bot "weekly-meal-planner" isn\'t in the library' };
  assert.deepEqual(await templateProblems(shopping(), scriptChecks, { libraryBots: new Set(["family-chef"]) }), [problem]);
  assert.deepEqual(await templateProblems(shopping(), scriptChecks, { libraryBots: (slug) => slug === "family-chef" }), [problem]);
});

test("an app larger than 512 KB is a problem with the app", async () => {
  const template = { ...shopping(), description: "x".repeat(512 * 1024) };
  assert.deepEqual(await templateProblems(template, scriptChecks), [{ where: "the app", message: "it's larger than 512 KB" }]);
});

test("a shared table it uses that isn't one of the shared tables is a problem with the app", async () => {
  const template = shopping();
  template.uses = [...template.uses, "no_such_table"];
  assert.deepEqual(await templateProblems(template, scriptChecks), [
    { where: "the app", message: 'it uses "no_such_table", which isn\'t one of the shared tables' }
  ]);
});

test("shared tables it uses that aren't a list of names are a problem with the app", async () => {
  assert.deepEqual(await templateProblems({ ...shopping(), uses: "contacts" }, scriptChecks), [
    { where: "the app", message: "its shared tables (uses) are a list of the shared tables' keys" }
  ]);
});
