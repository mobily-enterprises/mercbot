import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testFeatureEnv } from "../support/testEnv.mjs";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { createAccountFilesCleanup } from "../../packages/files/src/server/accountFiles.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createFileStorageRepository } from "../../packages/files/src/server/fileStorageRepository.js";

// A deleted account's own homes are emptied on Mercbot's storage (accountFiles.js), in two reads whatever the number of
// homes: the person's homes (JSKIT's workspaces repository) and where each keeps its files (file_storage), as
// FilesFeature.js wires it, on the disposable test database. Mercbot's storage is a stand-in that records which homes'
// folders it removed; every second home keeps its files in WebDAV storage, which stays.

async function setup(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { capabilities, resources: runtime, stop } = await startTestFeatures({
    knex,
    features: [UsersIdentityProvider, UsersExtensionsProvider, WorkspaceRecordsFeature, BotRecordsFeature],
    requires: { workspaces: "workspaces", records: "mercbot.bots.records" },
    inputs: { "runtime.env": testFeatureEnv }
  });
  cleanup.after(stop);
  const resources = await runtime.own("mercbot.files", FILES_OWNS, { requires: { records: capabilities.records } });
  const systemContext = runtime.declareSystemScope("mercbot.files", "the files tests' own account cleanup");

  /** A person owning `count` homes, every second one kept in WebDAV storage; answers them and their homes. */
  async function owner(count) {
    const stamp = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
    const [user] = await knex("users")
      .insert({ auth_provider: "test", auth_provider_user_sid: `afc-${stamp}`, email: `afc-${stamp}@example.com`, username: `afc${stamp}`, display_name: "Ada" })
      .returning("id");
    const userId = String(user.id);
    const homes = await knex("workspaces")
      .insert(Array.from({ length: count }, (_, at) => ({ slug: `afc-${stamp}-${at}`, name: `Home ${at}`, owner_user_id: userId, is_personal: false })))
      .returning("id");
    const homeIds = homes.map((home) => String(home.id));
    cleanup.after(() => knex("users").where({ id: userId }).del());
    cleanup.after(() => knex("workspaces").whereIn("id", homeIds).del());
    await knex("workspace_memberships").insert(homeIds.map((id) => ({ workspace_id: id, user_id: userId, role_sid: "owner", status: "active" })));
    const webdav = homeIds.filter((_, at) => at % 2 === 1);
    cleanup.after(() => knex("file_storage").whereIn("workspace_id", webdav).del());
    await knex("file_storage").insert(webdav.map((id) => ({ workspace_id: id, kind: "webdav", settings: seal({ url: "https://dav.example.com" }, randomBytes(32)) })));
    return { userId, homeIds, kept: homeIds.filter((_, at) => at % 2 === 0) };
  }

  /** The listener as FilesFeature.js registers it, and the homes whose folders it removed. */
  function listener() {
    const removed = [];
    const cleanupListener = createAccountFilesCleanup({
      store: { available: async () => true, removeOwnFolder: async (homeId) => void removed.push(homeId) },
      storageKinds: createFileStorageRepository(resources).kindsByHome,
      workspaces: capabilities.workspaces,
      options: Object.freeze({ context: systemContext("remove the files of the homes a deleted account owned") })
    });
    return { cleanupListener, removed };
  }
  return { knex, owner, listener };
}

test("a deleted account's homes are found in the same statements for 2 homes as for 40", async (context) => {
  const { knex, owner, listener } = await setup(context);
  const counts = [];
  for (const count of [2, 40]) {
    const { userId, kept } = await owner(count);
    const { cleanupListener, removed } = listener();
    counts.push(await queriesDuring(knex, () => cleanupListener.handle({ type: "account.deleting", userId })));
    assert.deepEqual(removed, kept, `${count} homes: only those on Mercbot's storage are emptied`);
  }
  assert.equal(counts[1], counts[0], `statements for 2 homes, then 40: ${counts.join(", ")}`);
});
