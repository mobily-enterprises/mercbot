import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Formulas run on cel-js, whose public API can't replace string.matches()'s RegExp or ask before <, <=, > and >=
// compare two values. Those two options (useRegExpEngine, useOrderGuard) come from a published fork of cel-js 8.0.0,
// offered upstream as a pull request, never from a patch applied to node_modules after each install. The fork is
// retired once a cel-js release carries them.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APPS_MANIFEST = path.join(ROOT, "packages/apps/package.json");
const FORK = "@mobily-enterprises/cel-js";
const CEL_JS = /^@[^/]+\/cel-js$/u;
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u;

function celJsDependency() {
  const { dependencies = {} } = JSON.parse(readFileSync(APPS_MANIFEST, "utf8"));
  const names = Object.keys(dependencies).filter((name) => CEL_JS.test(name));
  assert.equal(names.length, 1, `packages/apps/package.json declares one cel-js package, not: ${names.join(", ")}`);
  return { name: names[0], version: dependencies[names[0]] };
}

/** The installed package's entry file, as the apps package's own imports resolve it. */
function installedEntry(name) {
  return createRequire(APPS_MANIFEST).resolve(name);
}

function installedManifest(name) {
  const entry = installedEntry(name);
  const folder = path.join("node_modules", name) + path.sep;
  const directory = entry.slice(0, entry.lastIndexOf(folder) + folder.length);
  return JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
}

test("the apps package depends on the cel-js fork at an exact version", () => {
  const { name, version } = celJsDependency();
  assert.deepEqual(
    { name, exact: EXACT.test(version) },
    { name: FORK, exact: true },
    `depend on ${FORK} at an exact version in packages/apps/package.json, and import it in place of ${name}`
  );
});

test("the installed cel-js package is the fork itself", () => {
  assert.equal(installedManifest(celJsDependency().name).name, FORK);
});

test("the installed cel-js exports useRegExpEngine and useOrderGuard", async () => {
  const celJs = await import(pathToFileURL(installedEntry(celJsDependency().name)).href);
  assert.deepEqual(
    { useRegExpEngine: typeof celJs.useRegExpEngine, useOrderGuard: typeof celJs.useOrderGuard },
    { useRegExpEngine: "function", useOrderGuard: "function" }
  );
});

test("no patch changes cel-js in node_modules", () => {
  const folder = path.join(ROOT, "patches");
  const patches = existsSync(folder) ? readdirSync(folder).filter((name) => name.includes("cel-js")) : [];
  assert.deepEqual(patches, [], "the fork carries cel-js's two options: delete its patch from patches/");
});
