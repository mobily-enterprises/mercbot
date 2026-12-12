import assert from "node:assert/strict";
import test from "node:test";
import { useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";

// An app that follows its template has only its template's scripts (templates.js removeDroppedScripts, the templates
// review of 5 Dec): taking the template's update takes away, in the app's draft, a script the new version no longer has,
// as the template's own change, so the app isn't made a fork. A fork keeps them: they may be the person's own, which the
// Builder merges by hand.

const NOTES = Object.freeze({
  home: "list",
  screens: { list: { data: { all: { from: "notes" } }, content: [{ type: "list", rows: "=data.all", title: "=row.title", empty: "No notes." }] } }
});
/** A function script `key` answering its name back, with its one test. */
const echo = (key) => ({
  key,
  kind: "function",
  summary: `Answers the name back (${key})`,
  settings: { params: ["name"] },
  code: "function main(name) { return name }",
  tests: [{ name: "a name", input: ["Ada"], expect: "Ada" }]
});

/**
 * Template `key` with the scripts echo_a and echo_b installed and published in a home of the test's own; then its new
 * version, which has echo_a only, takes its place.
 */
async function installedThenDropped(context, key) {
  const home = await appsHome(context, { slug: `tpl-${key}` });
  const { apps: capability, options } = home;
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const template = { key, name: `Template ${key}`, definition: NOTES, tables: [{ key: "notes", fields: [{ key: "title", type: "text" }] }] };
  useTemplate({ ...template, scripts: [echo("echo_a"), echo("echo_b")] });
  const { app, errors } = await capability.installTemplate(ctx, key, {});
  assert.deepEqual(errors, []);
  await capability.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  useTemplate({ ...template, scripts: [echo("echo_a")] });
  /** The app's scripts as its draft has them: key, what the draft did to it, and its code. */
  const scripts = async () => (await capability.scripts.list(app.slug, { runs: 0 }, options)).scripts.map((script) => [script.key, script.draft ?? "live", script.code]);
  const forked = async () => (await capability.apps.get(app.slug, { version: "draft" }, options)).app.forked;
  return { home, capability, ctx, app, scripts, forked };
}

test("taking a template's update takes away, in the app's draft, a script its template dropped", async (context) => {
  const { capability, ctx, app, scripts } = await installedThenDropped(context, "drops_a_script");
  assert.deepEqual((await capability.updateFromTemplate(ctx, app.slug)).errors, []);
  assert.deepEqual(await scripts(), [
    ["echo_a", "changed", "function main(name) { return name }"],
    ["echo_b", "removed", "function main(name) { return name }"]
  ]);
});

test("a script its template dropped is taken away as the template's change, so the app isn't made a fork", async (context) => {
  const { capability, ctx, app, forked } = await installedThenDropped(context, "drops_unforked");
  await capability.updateFromTemplate(ctx, app.slug);
  assert.equal(await forked(), false);
});

test("a fork keeps the scripts its template dropped when the update is brought in", async (context) => {
  const { home, capability, ctx, app, scripts, forked } = await installedThenDropped(context, "drops_fork");
  const mine = { ...NOTES, brief: "My own notes." };
  assert.deepEqual((await capability.apps.saveDraft(ctx.actor, app.slug, mine, "My own change", home.options)).errors, []);
  assert.equal(await forked(), true);
  assert.deepEqual((await capability.updateFromTemplate(ctx, app.slug)).errors, []);
  assert.deepEqual(await scripts(), [
    ["echo_a", "changed", "function main(name) { return name }"],
    ["echo_b", "live", "function main(name) { return name }"]
  ]);
});
