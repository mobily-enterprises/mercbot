import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

// A copy on several servers is updated one server at a time, so for a while the release before runs beside the new one
// on the same database, and a migration runs while the old release still serves. Every migration after the baseline
// therefore only adds (expand): a table, a column, an index, a view, a constraint the old release already keeps. Taking
// something away (contract) waits for a later release, once no server runs code that reads it, and that migration says
// why it may (`exports.contracts`). A migration that drops or renames without saying so fails here, before it can erase
// rows or break the release still running.
const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..", "..");
const BASELINE = "20261113120000_baseline.cjs";
const TAKES_AWAY = [
  /\bdrop\s+(?:table|column|view|materialized\s+view|schema|type|function)\b/iu,
  /\.drop(?:Table|TableIfExists|Column|Columns|View|ViewIfExists|MaterializedView|Schema|SchemaIfExists)\s*\(/u,
  /\.rename(?:Table|Column)\s*\(/u,
  /\brename\s+(?:to|column)\b/iu,
  /\balter\s+column\s+\S+\s+(?:type|set\s+data\s+type|set\s+not\s+null|drop\s+not\s+null)\b/iu,
  /\.alter\s*\(/u,
  /\.(?:truncate|del|delete)\s*\(/u,
  /\b(?:truncate|delete\s+from)\b/iu
];

/** What a migration's `up` does that takes something away, or [] when it only adds. */
function takesAway(source) {
  return TAKES_AWAY.filter((pattern) => pattern.test(source)).map(String);
}

/** Every migration file under a folder and its folders, by name. */
function migrationsUnder(folder) {
  return readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return migrationsUnder(path.join(folder, entry.name));
    return entry.isFile() && entry.name.endsWith(".cjs") ? [path.join(folder, entry.name)] : [];
  });
}

/**
 * Every migration the check reads, all but the baseline: the app's, in each folder they run from (migrations/,
 * constraints/, and those package.json `jskit.migrations` runs after a package's), and Mercbot's own packages'.
 */
function checkedMigrations() {
  const packages = readdirSync(path.join(ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(ROOT, "packages", entry.name, "migrations")))
    .map((entry) => path.join("packages", entry.name, "migrations"));
  return [...migrationsUnder("migrations"), ...packages.flatMap(migrationsUnder)].filter((file) => path.basename(file) !== BASELINE);
}

test("the check reads the migrations of every folder they run from, the app's and its packages'", () => {
  const checked = checkedMigrations();
  for (const file of [
    path.join("migrations", "20270123120000_internet_day_shares.cjs"),
    path.join("migrations", "after-push-core", "20261204120100_push_core_rows.cjs"),
    path.join("packages", "websites", "migrations", "constraints", "20261113090000_websites.cjs")
  ]) {
    assert.ok(checked.includes(file), file);
  }
  assert.equal(checked.includes(path.join("migrations", BASELINE)), false);
});

test("every migration after the baseline only adds, unless it says why it may take away", () => {
  for (const file of checkedMigrations()) {
    const migration = require(path.join(ROOT, file));
    assert.equal(typeof migration.up, "function", `${file} has an up`);
    if (typeof migration.contracts === "string" && migration.contracts.trim()) continue;
    assert.deepEqual(takesAway(String(migration.up)), [], `${file}'s up takes something away; add instead, or say why it may (exports.contracts)`);
  }
});

test("the check sees a migration that drops, renames, deletes or changes a column, and lets one that adds through", () => {
  for (const source of [
    "await knex.schema.dropTable('home_balances')",
    "await knex.schema.dropTableIfExists('charge_holds')",
    "await knex.raw('drop table home_ledger')",
    "await knex.raw('ALTER TABLE usage_events DROP COLUMN charge_nano')",
    "await knex.schema.alterTable('bots', (t) => t.dropColumn('name'))",
    "await knex.schema.renameTable('bots', 'agents')",
    "await knex.raw('alter table bots rename column name to title')",
    "await knex.raw('alter table bots alter column name type text')",
    "await knex.raw('alter table usage_events alter column cost_nano drop not null')",
    "await knex.schema.alterTable('bots', (t) => t.string('name', 40).alter())",
    "await knex('home_top_ups').del()",
    "await knex.raw('truncate home_ledger')"
  ]) {
    assert.notDeepEqual(takesAway(source), [], source);
  }
  for (const source of [
    "await knex.raw('CREATE INDEX ix_apps_made_by_user ON apps (made_by_user_id)')",
    "await knex.schema.createTable('computer_hosts', (t) => t.string('server_id'))",
    "await knex.schema.alterTable('bots', (t) => t.string('title'))",
    "await knex.raw('alter table bots add column title text')"
  ]) {
    assert.deepEqual(takesAway(source), [], source);
  }
});

// CREATE INDEX CONCURRENTLY that fails part way leaves an invalid index behind, and the migration fails; run again,
// `IF NOT EXISTS` finds that invalid index and the migration is recorded done with no usable index. Every such
// migration from here on drops an invalid leftover first, as 20270127120100_usage_events_goal_chat_index.cjs does
// (reading pg_index.indisvalid). Those before it have run and are never edited. One after it that shipped without the
// check has run too, so it stays as it is, and a later migration repairs what it built: REPAIRED names each with its
// repair, which must exist, read indisvalid and build the same index again.
const LEFTOVER_CHECKED_AFTER = "20270201120000";
const REPAIRED = Object.freeze({
  "20270224150000_messages_for_user.cjs": { repair: "20270304120000_messages_for_user_index_valid.cjs", index: "ix_messages_for_user" }
});
const BUILDS_CONCURRENTLY = /create\s+(?:unique\s+)?index\s+concurrently\s+if\s+not\s+exists/iu;

test("an index built CONCURRENTLY IF NOT EXISTS first drops an invalid leftover of an earlier failed run", () => {
  const unguarded = checkedMigrations()
    .filter((file) => path.basename(file).slice(0, 14) > LEFTOVER_CHECKED_AFTER && !REPAIRED[path.basename(file)])
    .filter((file) => {
      const source = String(require(path.join(ROOT, file)).up);
      return BUILDS_CONCURRENTLY.test(source) && !/indisvalid/u.test(source);
    });
  assert.deepEqual(unguarded, [], "drop an invalid leftover first (see 20270127120100_usage_events_goal_chat_index.cjs)");
});

test("a migration that built its index without the check is followed by one that repairs that index", () => {
  const checked = checkedMigrations();
  for (const [original, { repair, index }] of Object.entries(REPAIRED)) {
    const originalFile = checked.find((file) => path.basename(file) === original);
    const repairFile = checked.find((file) => path.basename(file) === repair);
    assert.ok(originalFile, `${original} is a migration`);
    assert.ok(repairFile, `${original} built ${index} with no indisvalid check; ${repair} must repair it`);
    assert.ok(repair > original, `${repair} runs after ${original}`);
    assert.ok(String(require(path.join(ROOT, originalFile)).up).includes(index), `${original} builds ${index}`);
    const source = String(require(path.join(ROOT, repairFile)).up);
    assert.ok(/indisvalid/u.test(source), `${repair} reads pg_index.indisvalid`);
    assert.ok(BUILDS_CONCURRENTLY.test(source), `${repair} builds the index again CONCURRENTLY IF NOT EXISTS`);
    assert.ok(readFileSync(path.join(ROOT, repairFile), "utf8").includes(`"${index}"`), `${repair} repairs ${index}`);
  }
});
