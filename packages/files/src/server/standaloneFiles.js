// readable-check: allow no-direct-knex - infrastructure: opens the file store for an operator's data move run by hand, handing the command's database connection to its own standalone files_keys handle
import fs from "node:fs/promises";
import path from "node:path";
import { createStandaloneResources } from "@jskit-ai/resource-runtime/server";
import { filesFolder } from "@local/account/data-folder";
import { createFileStore } from "./fileStore.js";
import { createFilesVolume, databaseFilesKeys } from "./filesVolume.js";
import { createOfficeApps } from "./officeApps.js";
import { s3Settings } from "./s3Bucket.js";
import { filesKeyResource } from "./tableResources.js";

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
 * server's would lose what it hasn't sent yet. `stop()` sends what the command changed to the bucket; call it before
 * the command ends.
 * @param {{ env: Record<string, string | undefined>, knex: import("knex").Knex }} options
 * @returns {Promise<{ store: import("./types.js").FileStore, apps: import("./types.js").Files["apps"],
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
  const keys = bucket
    ? databaseFilesKeys(await createStandaloneResources({
      knex,
      feature: "mercbot.files-command",
      owns: [filesKeyResource],
      systemScope: "read which files key the files bucket uses, for a command run by hand"
    }).then(({ resources, systemContext }) => ({ filesKeys: resources.filesKeys, systemContext })))
    : null;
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
    stop: async () => {
      if (volume.kind === "bucket") await volume.stop();
    }
  };
}
