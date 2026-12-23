// readable-check: allow no-direct-knex - infrastructure: opens the file store for an operator's data move run by hand, handing the command's database connection to its own standalone files_keys and file_storage handles
import fs from "node:fs/promises";
import path from "node:path";
import { createStandaloneResources } from "@jskit-ai/resource-runtime/server";
import { filesFolder } from "@local/account/data-folder";
import { createFileStore } from "./fileStore.js";
import { createFilesVolume, databaseFilesKeys } from "./filesVolume.js";
import { createOfficeApps } from "./officeApps.js";
import { s3Settings } from "./s3Bucket.js";
import { fileStorageResource, filesKeyResource } from "./tableResources.js";

/** file_storage's search for a command: the rows of some homes. */
const STORAGE_OF_HOMES = Object.freeze({ workspaceIds: { type: "array", actualField: "workspaceId", filterOperator: "in" } });
// The homes one read of `storageOf` asks about.
const HOMES_A_READ = 1000;

/**
 * Whether the server's environment keeps its files in the files bucket (D-91): its settings and the passphrase given.
 * @param {Record<string, string | undefined>} env
 */
const usesBucket = (env) => {
  const settings = s3Settings(env);
  return Boolean(settings && !settings.missing.length && String(env.MERCBOT_FILES_PASSPHRASE ?? ""));
};

/**
 * The file store for a command run by hand beside the servers (a data move), with the server's own environment, on
 * homes that keep their files on Mercbot's own storage only: a home's own storage (D-26) isn't opened, so the caller
 * leaves those homes alone. With the files bucket, the command's working copy is MERCBOT_FILES_DIR, which must be an
 * empty folder of its own: the bucket empties its working copy when it starts using it (filesVolume.js), so a running
 * server's would lose what it hasn't sent yet. `storageOf(homeIds)` answers where some homes keep their files, a read
 * for each HOMES_A_READ of them: a Map by home id of `{ kind, moveStatus }`, a home with no row (Mercbot's own storage,
 * never moved) missing from it. `stop()` sends what the command changed to the bucket; call it before the command ends.
 * @param {{ env: Record<string, string | undefined>, knex: import("knex").Knex }} options
 * @returns {Promise<{ store: import("./types.js").FileStore, apps: import("./types.js").Files["apps"],
 *   storageOf: (homeIds: ReadonlyArray<string>) => Promise<Map<string, { kind: string, moveStatus: string | null }>>,
 *   stop: () => Promise<void> }>}
 */
export async function openStandaloneFiles({ env, knex }) {
  const bucket = usesBucket(env);
  if (bucket) {
    const dir = String(env.MERCBOT_FILES_DIR ?? "").trim();
    const fix = "set MERCBOT_FILES_DIR to an empty folder of this command's own, never a server's";
    if (!dir) throw new Error(`this server keeps its files in the files bucket, and the command needs a working copy of its own: ${fix}.`);
    const names = await fs.readdir(path.resolve(dir)).catch((error) => {
      if (error?.code === "ENOENT") return [];
      throw error;
    });
    if (names.length) throw new Error(`${path.resolve(dir)} isn't empty, and the files bucket empties its working copy when it starts: ${fix}.`);
  }
  const { resources, systemContext } = await createStandaloneResources({
    knex,
    feature: "mercbot.files-command",
    owns: [filesKeyResource, { resource: fileStorageResource, searchSchema: STORAGE_OF_HOMES }],
    systemScope: "read which files key the files bucket uses and where homes keep their files, for a command run by hand"
  });
  const keys = bucket ? databaseFilesKeys({ filesKeys: resources.filesKeys, systemContext }) : null;
  const volume = createFilesVolume({ env, folder: filesFolder(env), keys });
  const store = createFileStore({
    root: env.MERCBOT_FILES_DIR,
    fallback: filesFolder(env),
    volume,
    ownStorage: async () => null,
    settle: async () => {},
    explain: async () => {}
  });
  return {
    store,
    apps: createOfficeApps({ store, env }),
    async storageOf(homeIds) {
      const ids = [...new Set(homeIds.map(String))];
      const storage = new Map();
      // HOMES_A_READ homes a read: PostgreSQL takes at most 65,535 values in one statement.
      for (let start = 0; start < ids.length; start += HOMES_A_READ) {
        const rows = await resources.fileStorage.queryAll(
          { filters: { workspaceIds: ids.slice(start, start + HOMES_A_READ) }, fields: ["workspaceId", "kind", "moveStatus"] },
          { context: systemContext("read where some homes keep their files, for a command run by hand") }
        );
        for (const row of rows) storage.set(String(row.workspaceId), { kind: row.kind, moveStatus: row.moveStatus ?? null });
      }
      return storage;
    },
    stop: async () => {
      if (volume.kind === "bucket") await volume.stop();
    }
  };
}
