import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// Mercbot's packages (packages/*) are imported by their `exports` names, here and by copies built on Mercbot, which import some
// that nothing in this repository does: a moved or renamed file would pass every other test and break only there. JSKIT
// starts each runtime provider from its `entrypoint`, by its `export` name. Each is read from the files, not imported:
// a client provider's module needs a browser.
const PACKAGES = new URL("../../packages/", import.meta.url).pathname;
const packages = readdirSync(PACKAGES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(path.join(PACKAGES, entry.name, "package.json")))
  .map((entry) => ({ folder: path.join(PACKAGES, entry.name), manifest: JSON.parse(readFileSync(path.join(PACKAGES, entry.name, "package.json"), "utf8")) }));

const isFile = (file) => existsSync(file) && statSync(file).isFile();
/** Every file an `exports` entry names: a path, or each condition's path. */
const targetsOf = (target) => (typeof target === "string" ? [target] : Object.values(target).flatMap(targetsOf));
/** Whether a module's source declares `name` as one of its exports. */
const declares = (source, name) =>
  new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function\\*?|class|const|let|var)\\s+${name}\\b`, "u").test(source) ||
  [...source.matchAll(/\bexport\s*\{([^}]*)\}/gu)].some(([, names]) => names.split(",").some((entry) => entry.trim().split(/\s+as\s+/u).at(-1) === name));

test("every package's exports name a file that is there", () => {
  const missing = packages.flatMap(({ folder, manifest }) =>
    Object.entries(manifest.exports || {}).flatMap(([name, target]) =>
      targetsOf(target).filter((file) => !isFile(path.join(folder, file))).map((file) => `${manifest.name}${name.slice(1)} → ${file}`)));
  assert.deepEqual(missing, []);
  assert.equal(packages.length, 11, "every package under packages/ is read");
  assert.equal(packages.find(({ manifest }) => manifest.name === "@local/account").manifest.exports["./push-keys"], "./src/server/pushKeys.js");
});

test("every package's runtime providers are files that export the provider by its name", () => {
  const wrong = [];
  for (const { folder, manifest } of packages) {
    for (const side of ["server", "client"]) {
      for (const { entrypoint, export: name } of manifest.jskit?.runtime?.[side]?.providers || []) {
        const file = path.join(folder, entrypoint);
        if (!isFile(file)) wrong.push(`${manifest.name} ${side}: ${entrypoint} isn't there`);
        else if (!declares(readFileSync(file, "utf8"), name)) wrong.push(`${manifest.name} ${side}: ${entrypoint} doesn't export ${name}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test("a provider's export is found however its module declares it, and only by its whole name", () => {
  assert.equal(declares("export class AccountFeature {}", "AccountFeature"), true);
  assert.equal(declares("export const ToursFeature = defineFeature({});", "ToursFeature"), true);
  assert.equal(declares("const made = 1;\nexport { made as MainClientProvider };", "MainClientProvider"), true);
  assert.equal(declares("export const ToursFeatures = 1;", "ToursFeature"), false);
  assert.equal(declares("const ToursFeature = 1;", "ToursFeature"), false);
});
