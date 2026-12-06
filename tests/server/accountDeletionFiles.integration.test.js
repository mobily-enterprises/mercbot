import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A deleted account's homes go with it, and so do their files on Mercbot's own storage: the files feature listens for
// JSKIT's account.deleting (FilesFeature.js, accountFiles.js), here through the app's own DELETE /api/account on the
// disposable test database, with Mercbot's storage in a folder of the test's own.
for (const name of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "TEST_DB_NAME"]) {
  assert.ok(process.env[name]?.trim(), `${name} must explicitly identify a disposable test database.`);
}
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const PASSWORD = "Account-files-test-password-2026!";
const exists = (file) => access(file).then(() => true, () => false);

test("deleting an account through DELETE /api/account empties its own homes' files on Mercbot's storage, and no other home's", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const filesDir = await tempFolder(cleanup, "mercbot-account-files-");
  await writeFile(path.join(filesDir, ".mercbot-files"), "");
  const app = await createServer({
    runtimeEnv: {
      ...testServerEnv(),
      AUTH_LOCAL_SESSION_SECRET: "account-files-test-only-secret",
      // Registering signs in at once here; the app itself confirms new accounts' email (JSKIT local auth).
      AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
      DB_CLIENT: "pg",
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      APP_ENV: "test",
      PORT: "3001",
      SERVER_SURFACE: "all",
      MERCBOT_FILES_DIR: filesDir
    }
  });
  cleanup.after(() => app.close());
  const request = browser(app);
  const email = `files-${randomUUID()}@example.test`;
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const userId = String((await knex("users").where({ email }).first("id")).id);

  // A home the person owns, and someone else's home, each with a file on Mercbot's storage.
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [other] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `adf-${stamp}`, email: `adf-${stamp}@example.com`, username: `adf${stamp}`, display_name: "Ben" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: other.id }).del());
  const [own] = await knex("workspaces").insert({ slug: `adf-own-${stamp}`, name: "Own", owner_user_id: userId, is_personal: false }).returning("id");
  const [theirs] = await knex("workspaces").insert({ slug: `adf-theirs-${stamp}`, name: "Theirs", owner_user_id: other.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").whereIn("id", [own.id, theirs.id]).del());
  await knex("workspace_memberships").insert({ workspace_id: own.id, user_id: userId, role_sid: "owner", status: "active" });
  const fileOf = (homeId) => path.join(filesDir, "homes", String(homeId), "shared", "notes.txt");
  for (const homeId of [own.id, theirs.id]) {
    await mkdir(path.dirname(fileOf(homeId)), { recursive: true });
    await writeFile(fileOf(homeId), "kept on Mercbot's storage");
  }

  const deleted = await request("DELETE", "/api/account", { json: { password: PASSWORD } });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(await knex("users").where({ id: userId }).first(), undefined, "the account is gone");
  assert.deepEqual(
    [await exists(path.join(filesDir, "homes", String(own.id))), await exists(fileOf(theirs.id))],
    [false, true]
  );
});
