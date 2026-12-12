import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The database half of `mercbot restore`, and of an upgrade's way back after a failed migration (scripts/mercbot, D-81),
// with PostgreSQL's own tools on this file's own test database (the migrations' whole schema and the three test users):
// a backup's database replaces the whole database, or, when the backup can't be read whole, nothing in it changes.
const MERCBOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/mercbot");
const ABOUT_THE_BACKUP = "Mercbot's backup of its database can't be read whole, so the database was left as it was.";

/** Runs one of scripts/mercbot's functions as `mercbot` runs it, on this file's own test database. */
function mercbotFunction(name, ...args) {
  assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "the file's own test database");
  // Only the test database's own connection: the script reads nothing else of this process's settings.
  const database = Object.fromEntries(["DB_CLIENT", "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME"].map((setting) => [setting, process.env[setting] ?? ""]));
  const home = mkdtempSync(path.join(os.tmpdir(), "mercbot-restore-"));
  try {
    // Sourced, scripts/mercbot only defines its functions; mercbot_main sets these options before it calls one.
    return spawnSync("bash", ["-c", 'source "$1"; shift; set -euo pipefail; "$@"', "mercbot-function", MERCBOT, name, ...args], {
      env: { PATH: process.env.PATH, HOME: home, ...database },
      encoding: "utf8"
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The database as `mercbot backup` saves it, in a file of its own. */
function backup(context) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "mercbot-dump-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const dump = path.join(folder, "database.dump");
  const saved = mercbotFunction("mercbot_pg", "pg_dump", "--format=custom", "--no-owner", `--file=${dump}`);
  assert.equal(saved.status, 0, saved.stderr);
  return dump;
}

async function figures(knex) {
  const [{ tables }] = (await knex.raw("select count(*)::int as tables from pg_tables where schemaname = 'public'")).rows;
  const users = await knex("users").orderBy("id").pluck("email");
  return { tables, users };
}

const AFTER_THE_BACKUP = "after-the-backup@example.com";

async function addPerson(knex) {
  await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: "after-the-backup", email: AFTER_THE_BACKUP,
    username: "afterthebackup", display_name: "After the backup"
  });
}

/**
 * The file's own database connection, closed once the test ends, after taking away what the test adds after its backup
 * (a restore that worked already has), so neither test depends on the other having run, or run first.
 */
async function connected(context) {
  const knex = await connectTestDatabase();
  context.after(async () => {
    await knex("users").where({ email: AFTER_THE_BACKUP }).del();
    await knex.schema.dropTableIfExists("made_after_the_backup");
    await knex.destroy();
  });
  return knex;
}

const TEST_USERS = ["test-user-1@example.com", "test-user-2@example.com", "test-user-3@example.com"];

test("a restore replaces the whole database with the backup's", async (context) => {
  const knex = await connected(context);
  const atBackup = await figures(knex);
  assert.deepEqual(atBackup.users, TEST_USERS);
  const dump = backup(context);
  await addPerson(knex);
  await knex.schema.createTable("made_after_the_backup", (table) => table.increments("id"));

  const restored = mercbotFunction("mercbot_restore_database", dump);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(await figures(knex), atBackup);
});

test("a backup that can't be read whole leaves the database as it was", async (context) => {
  const knex = await connected(context);
  const dump = backup(context);
  // Cut short, as a copy that ran out of disk or an interrupted download leaves it: its tables are named in full at the
  // start, and its rows stop halfway.
  const whole = readFileSync(dump);
  writeFileSync(dump, whole.subarray(0, Math.floor(whole.length / 2)));
  await addPerson(knex);
  const before = await figures(knex);
  assert.deepEqual(before.users, [...TEST_USERS, AFTER_THE_BACKUP]);

  const refused = mercbotFunction("mercbot_restore_database", dump);
  assert.deepEqual(await figures(knex), before);
  // pg_restore says, in its own words, where the backup ends; then psql stops at Mercbot's error (ON_ERROR_STOP), which
  // it ends with 3.
  const [restoreSaid, ...psqlSaid] = refused.stderr.split("\n");
  assert.match(restoreSaid, /^pg_restore: error: /u, refused.stderr);
  assert.deepEqual({ status: refused.status, said: psqlSaid }, {
    status: 3,
    said: [`psql:<stdin>:4: ERROR:  ${ABOUT_THE_BACKUP}`, "CONTEXT:  PL/pgSQL function inline_code_block line 1 at RAISE", ""]
  }, refused.stderr);
});
