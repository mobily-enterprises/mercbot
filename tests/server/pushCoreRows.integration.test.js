import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";
import { createKnexMigrationConfigFromApp } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Mercbot's notification devices and settings carried into push-core's tables (D-262), on the disposable test
// database: the migrations a database that had Mercbot's own tables runs, in their order (Mercbot's tables, put aside,
// push-core's made, the rows carried across), in a schema of the test's own, inside a transaction rolled back after.
// Each device becomes a webpush device push-core finds by its hash, and each person's three switches the kinds they
// turned off, with everything else as it was.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const require = createRequire(import.meta.url);
const knex = await connectTestDatabase();
after(() => knex.destroy());

const MIGRATIONS = [
  require("../../migrations/20261129120000_push_notifications.cjs"),
  require("../../migrations/20261204120000_push_tables_aside.cjs"),
  require("../../node_modules/@jskit-ai/push-core/migrations/push_devices_initial.cjs"),
  require("../../node_modules/@jskit-ai/push-core/migrations/push_settings_initial.cjs"),
  require("../../migrations/after-push-core/20261204120100_push_core_rows.cjs")
];
const KEYS = Object.freeze({ p256dh: `B${"x".repeat(86)}`, auth: "abcdefghijklmnop" });

test("every device and setting Mercbot kept is in push-core's tables, exactly, and Mercbot's own tables are gone", async () => {
  const schema = `push_rows_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`create schema ${schema}`);
    await trx.raw(`set local search_path to ${schema}, public`);
    await MIGRATIONS[0].up(trx);
    const stamp = randomBytes(4).toString("hex");
    const people = (await trx("public.users").insert(["Ann", "Ben", "Cat"].map((name, index) => ({
      auth_provider: "test",
      auth_provider_user_sid: `rows-${stamp}-${index}`,
      email: `rows-${stamp}-${index}@example.com`,
      username: `rows${stamp}${index}`,
      display_name: name
    }))).returning("id")).map((row) => String(row.id));
    const [ann, ben, cat] = people;
    const added = new Date("2026-11-30T09:00:00Z");
    const sentAt = new Date("2026-12-02T18:30:00Z");
    const changed = new Date("2026-12-01T12:00:00Z");
    const endpoint = (name) => `https://fcm.googleapis.com/fcm/send/${stamp}-${name}`;
    await trx("push_devices").insert([
      { user_id: ann, endpoint: endpoint("ann-phone"), ...KEYS, label: "Chrome on Android", created_at: added, last_sent_at: sentAt, failures: 0 },
      { user_id: ann, endpoint: endpoint("ann-mac"), ...KEYS, label: "", created_at: added, failures: 3 },
      { user_id: ben, endpoint: endpoint("ben"), ...KEYS, label: "Safari on Mac", created_at: added, failures: 1 }
    ]);
    await trx("push_settings").insert([
      { user_id: ann, results: true, waiting: true, messages: true, show_text: true, updated_at: changed },
      { user_id: ben, results: false, waiting: true, messages: false, show_text: false, quiet_from: "22:00", quiet_to: "07:00", time_zone: "Europe/Rome", updated_at: changed },
      { user_id: cat, results: true, waiting: false, messages: true, show_text: true, quiet_from: null, quiet_to: null, updated_at: changed }
    ]);
    for (const migration of MIGRATIONS.slice(1)) await migration.up(trx);

    const devices = await trx("push_devices").whereIn("user_id", people).orderBy("id")
      .select("user_id", "kind", "token", "token_hash", "p256dh", "auth", "app_id", "environment", "label", "failures", "last_seen_at", "created_at", "updated_at");
    const hash = (token) => createHash("sha256").update(`webpush:${token}`).digest("hex");
    const device = (userId, name, label, failures, updatedAt) => ({
      user_id: userId,
      kind: "webpush",
      token: endpoint(name),
      token_hash: hash(endpoint(name)),
      ...KEYS,
      app_id: null,
      environment: null,
      label,
      failures,
      last_seen_at: added,
      created_at: added,
      updated_at: updatedAt
    });
    assert.deepEqual(devices.map((row) => ({ ...row, user_id: String(row.user_id) })), [
      device(ann, "ann-phone", "Chrome on Android", 0, sentAt),
      device(ann, "ann-mac", null, 3, added),
      device(ben, "ben", "Safari on Mac", 1, added)
    ]);
    const settings = await trx("push_settings").whereIn("user_id", people).orderBy("id")
      .select("user_id", "kinds_off", "show_text", "quiet_from", "quiet_to", "time_zone", "created_at", "updated_at");
    const setting = (userId, kindsOff, showText, quiet = {}) => ({
      user_id: userId,
      kinds_off: kindsOff,
      show_text: showText,
      quiet_from: quiet.from ?? null,
      quiet_to: quiet.to ?? null,
      time_zone: quiet.zone ?? null,
      created_at: changed,
      updated_at: changed
    });
    assert.deepEqual(settings.map((row) => ({ ...row, user_id: String(row.user_id) })), [
      setting(ann, "", true),
      setting(ben, "results,messages", false, { from: "22:00", to: "07:00", zone: "Europe/Rome" }),
      setting(cat, "waiting", true)
    ]);
    const left = await trx.raw("select table_name from information_schema.tables where table_schema = ? order by table_name", [schema]);
    assert.deepEqual(left.rows.map((row) => row.table_name), ["push_devices", "push_queue", "push_settings"], "Mercbot's own tables are gone");
  } finally {
    await trx.rollback();
  }
});

test("a database that ran Mercbot's push migration runs what is left in that order: aside, push-core's, then the rows", async () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const { migrations } = await createKnexMigrationConfigFromApp({ client: "pg", environment: testServerEnv({ APP_ENV: "test" }), appRoot: root });
  const folders = migrations.directory.map((directory) => path.relative(root, directory));
  const at = (folder) => folders.indexOf(folder);
  const pushCore = folders.findIndex((folder) => folder.endsWith(path.join("@jskit-ai", "push-core", "migrations")));
  assert.ok(at("migrations") >= 0 && pushCore > at("migrations"), `push-core's migrations run after Mercbot's own: ${folders.join(", ")}`);
  assert.equal(at(path.join("migrations", "after-push-core")), pushCore + 1, "the rows are carried just after push-core makes its tables");
  assert.ok(at(path.join("migrations", "constraints")) > pushCore + 1, "and the constraints after them");
  const own = (await import("node:fs/promises")).readdir(path.join(root, "migrations"));
  assert.deepEqual((await own).filter((name) => name.endsWith(".cjs") && /push/u.test(name)).sort(), ["20261129120000_push_notifications.cjs", "20261204120000_push_tables_aside.cjs"],
    "the old migration stays where production ran it, beside the one that puts its tables aside");
});
