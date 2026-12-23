import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { ownerMember } from "../support/homeMembers.mjs";

// What a screen request works out from its app's version (the speed pass, apps.js createDerivedDefinitions): the
// definition by names and as its screens run is worked out once per server while the version's row and the home's
// tables are the same, not again on every query, button and open (2–6 ms of CPU each for the bigger apps); the registry
// keeps its table objects when its 5-second reload finds them unchanged, so that holds past the reload; a saved draft is
// worked out again.

/** Learn to program installed in a home of its own (`slug`), and its draft as screens run it. */
async function learnToProgram(context, slug) {
  const home = await appsHome(context, { slug });
  await ownerMember(home);
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "learn_to_program", {});
  assert.deepEqual(errors, []);
  const running = () => home.apps.apps.get(app.slug, { version: "draft", botNames: false, running: true }, home.options);
  return { home, ctx, app, running };
}

test("a version's running definition is worked out once while it and the home's tables stay the same", async (context) => {
  const { running } = await learnToProgram(context, "derived-defs-once");
  const first = await running();
  assert.equal((await running()).definition, first.definition, "the same running definition, not worked out again");
  assert.ok(Object.isFrozen(first.definition.screens), "shared, so frozen");
});

test("a version's running definition is kept past the registry's reload that finds the tables unchanged", async (context) => {
  const { home, running } = await learnToProgram(context, "derived-defs-reload");
  const first = await running();
  // Past the registry's 5 seconds, its reload finds the tables unchanged and keeps them, and so the definition.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tables = await home.apps.registry.loadTables(home.options);
  context.mock.timers.tick(6000);
  assert.equal(await home.apps.registry.loadTables(home.options), tables, "the same tables after a reload that found them unchanged");
  assert.equal((await running()).definition, first.definition);
});

test("a saved draft's running definition is worked out again, as saved", async (context) => {
  const { home, ctx, app, running } = await learnToProgram(context, "derived-defs-saved");
  const first = await running();
  const named = (await home.apps.apps.get(app.slug, { version: "draft" }, home.options)).definition;
  const start = named.home;
  await home.apps.apps.saveDraft(ctx.actor, app.slug, { ...named, screens: { ...named.screens, [start]: { ...named.screens[start], title: "Today's code" } } }, "title", home.options, { fromTemplate: true });
  const saved = await running();
  assert.notEqual(saved.definition, first.definition);
  assert.equal(saved.definition.screens[start].title, "Today's code");
});
