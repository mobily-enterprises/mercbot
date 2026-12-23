import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Every table of a Mercbot package (its resource's `tableName` in `src/server`) is queried only by that
// package: another package's source never names it in a query (in SQL after FROM, JOIN, INTO or UPDATE, or as Knex's
// `knex("…")` or `.join("…")`), so a change to a table's shape stays with its owner. A package that needs another's
// table asks its owner.

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PACKAGES = path.join(ROOT, "packages");

/** A table a line queries: after an SQL keyword, or opened or joined with Knex. */
const QUERIED = /(?:\b(?:FROM|JOIN|INTO|UPDATE)\s+|\b(?:knex|trx|db)\(\s*["'`]|[jJ]oin\(\s*["'`])([a-z_][a-z_0-9]*)\b/gu;

/** Every .js file under a folder; none when it isn't there. */
const jsFiles = (folder) => (existsSync(folder) ? readdirSync(folder, { withFileTypes: true, recursive: true }) : [])
  .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
  .map((entry) => path.join(entry.parentPath, entry.name));

/** A file's text with its comments blanked, lines kept. */
const withoutComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, " "))
  .replace(/(^|[^:"'`\\])\/\/.*$/gmu, "$1");

const packageNames = readdirSync(PACKAGES, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const sources = Object.fromEntries(packageNames.map((name) => [name, jsFiles(path.join(PACKAGES, name, "src"))]));

/** Each package's tables, by table name. */
function owners() {
  const owned = new Map();
  for (const name of packageNames) {
    for (const file of sources[name].filter((each) => each.includes(`${path.sep}server${path.sep}`))) {
      for (const [, table] of readFileSync(file, "utf8").matchAll(/\btableName:\s*["']([a-z_][a-z_0-9]*)["']/gu)) owned.set(table, name);
    }
  }
  return owned;
}

test("no package's source queries a table another package owns", () => {
  const owned = owners();
  const found = [];
  for (const name of packageNames) {
    for (const file of sources[name]) {
      withoutComments(readFileSync(file, "utf8")).split("\n").forEach((line, at) => {
        for (const [, table] of line.matchAll(QUERIED)) {
          const owner = owned.get(table);
          if (owner && owner !== name) found.push(`${path.relative(ROOT, file)}:${at + 1} ${table} (${owner}'s)`);
        }
      });
    }
  }
  assert.deepEqual(found, []);
});
