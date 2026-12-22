import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// No installed package is changed in place after an install (the owner, 21 Dec 2026). A bug in a dependency is fixed
// in its own release, or in a published fork while its fix waits upstream (as cel-js's is), never by a patch that
// patch-package reapplies after every `npm ci`.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const FIX = "fix it in the package's own release or a published fork, never in place: see D-329";

test("no patches folder holds changes to installed packages", () => {
  assert.equal(existsSync(path.join(ROOT, "patches")), false, `patches/ exists: ${FIX}`);
});

test("no script applies patches after an install, and patch-package is no dependency", () => {
  const scripts = Object.entries(manifest.scripts || {}).filter(([, command]) => /patch-package/u.test(command)).map(([name]) => name);
  const declared = ["dependencies", "devDependencies", "optionalDependencies"].filter((field) => manifest[field]?.["patch-package"]);
  assert.deepEqual({ scripts, declared }, { scripts: [], declared: [] }, FIX);
});
