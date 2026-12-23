import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// A button's `v-pending` works only where its component imports the directive: nothing registers it for the whole app,
// and an unresolved directive in `<script setup>` is silently skipped, so the button keeps taking presses while its
// action runs and never reads as pending. These checks read only the files.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IMPORT = 'import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";';

/** Every .vue file under `dir`, relative to the root, node_modules left out. */
function vueFiles(dir) {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : vueFiles(relative);
    return entry.name.endsWith(".vue") ? [relative] : [];
  });
}

test("every component using v-pending imports the directive", () => {
  const missing = ["src", "packages"].flatMap(vueFiles).filter((file) => {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    return /\bv-pending=/u.test(source) && !/\bimport\s*\{[^}]*\bvPending\b[^}]*\}\s*from/u.test(source);
  });
  assert.deepEqual(missing, [], `Add \`${IMPORT}\` to: ${missing.join(", ")}`);
});
