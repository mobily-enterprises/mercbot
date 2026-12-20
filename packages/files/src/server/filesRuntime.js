import { filesFolder } from "@local/account/data-folder";
import { createMediaGuard } from "@local/account/media-check";
import { createDriveStorage } from "./driveStorage.js";
import { createFileMoves } from "./fileMoves.js";
import { createFileStorageRepository } from "./fileStorageRepository.js";
import { createFileStore } from "./fileStore.js";
import { createInternetUsage, internetLimits } from "./internetUsage.js";
import { createFilesVolume, databaseFilesKeys } from "./filesVolume.js";
import { createMediaChecks } from "./mediaChecks.js";
import { createOfficeApps } from "./officeApps.js";
import { createPages } from "./pages.js";
import { createRemoteMounts } from "./remoteMounts.js";
import { sandboxUser } from "./gvisor.js";
import { createPrograms } from "./programs.js";
import { createShell } from "./shell.js";
import { createShellRuns } from "./shellRuns.js";
import { createStorageSettings } from "./storageSettings.js";

/**
 * The `mercbot.files` capability: the file store, the office apps, each home's own storage, its
 * mounts and the moves of its files between storages (D-80), the bots' command line on the same
 * folders and what its commands use of the internet (`internet`, D-127), the pages bots write there (D-74), where a
 * batch of homes keep their files, and how a copy built on Mercbot checks pictures and videos (`media`, D-90).
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources this feature's handles
 * @param {(reason: string) => object} dependencies.systemContext the feature's system scope
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("@local/account/server/types").Meter} [dependencies.meter] what the commands run is recorded through
 * @param {import("@local/account/server/types").MediaCheck | null} dependencies.mediaCheck a copy's checker (D-90), or null
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations a Google Drive's account (D-80)
 * @param {{ webdavStorage?: { enabled?: boolean, privateAddresses?: boolean } }} [dependencies.config] the app's configuration: whether this copy
 *   offers WebDAV storage (D-208)
 * @param {object} dependencies.records mercbot.bots.records: the line a later check's removal of a bot's saved file
 *   leaves in its chat (D-90)
 * @param {import("@local/notices/server/types").Notices} dependencies.notices that chat's open pages hear of the line
 * @param {import("@local/account/server/types").SealedValues | null | undefined} dependencies.sealed the account's sealed
 *   values, which seal each home's storage settings (fileMoves.js STORAGE_AT)
 */
export function createFilesRuntime({
  resources, systemContext, env, meter, integrations, mediaCheck, records, notices, config = {}, sealed
}) {
  const drive = createDriveStorage({ integrations, systemContext, env });
  // A Google Drive mount's keys come through the home's storage choice, so a mount the home left gets none; and a working
  // copy whose home's storage is gone is removed at the next sweep (D-317).
  const webdavPrivate = config.webdavStorage?.privateAddresses !== false;
  const mounts = createRemoteMounts({
    env,
    privateAddresses: webdavPrivate,
    driveKey: (homeId, settings, why) => storage.driveKey(homeId, settings, why),
    kept: (mounted) => storage.kept(mounted)
  });
  const runs = createShellRuns({ shellRuns: resources.shellRuns, systemContext });
  // The files bucket (D-91), when its settings are given; otherwise files stay in the files folder.
  const keys = databaseFilesKeys({ filesKeys: resources.filesKeys, systemContext });
  const volume = createFilesVolume({ env, folder: filesFolder(env), keys });
  const store = createFileStore({
    root: env.MERCBOT_FILES_DIR,
    fallback: filesFolder(env),
    volume,
    ownStorage: (homeId, how) => storage.folder(homeId, how),
    settle: mounts.settle,
    explain: (homeId) => storage.explain(homeId)
  });
  // Choosing other storage moves every file there first (D-80).
  const moves = createFileMoves({ fileStorage: resources.fileStorage, systemContext, env, store, mounts, drive, runs, sealed });
  const webdav = config.webdavStorage?.enabled !== false;
  const storage = createStorageSettings({
    fileStorage: resources.fileStorage, systemContext, env, mounts, drive, moves, webdav, webdavPrivate, sealed
  });
  const media = createMediaChecks({
    guard: createMediaGuard(mediaCheck), mediaChecks: resources.mediaChecks, systemContext, store, records, notices
  });
  const apps = createOfficeApps({ store, env });
  // With a separate sandbox user (D-49) this server writes group-writable files too, so the
  // sandbox can change what it made and the other way round.
  if (sandboxUser(env)) process.umask(0o002);
  // What bots' commands may use of the internet, per command, bot and home (D-127).
  const internet = createInternetUsage({
    internetDays: resources.internetDays, internetMinutes: resources.internetMinutes, systemContext, limits: internetLimits(env)
  });
  const shell = createShell({ store, runs, env, meter, media, internet });
  // Apps' programs on their bot's computer (D-146), in the same sandboxes.
  const programs = createPrograms({ env, meter, internet });
  const pages = createPages({ store, resources, systemContext, env });
  return Object.freeze({
    store,
    volume,
    apps,
    storage,
    mounts,
    moves,
    shell,
    programs,
    pages,
    media,
    internet,
    commandOutput: runs.commandOutput,
    // Where each of a batch of homes keeps its files, in every home a system context reaches.
    storageKinds: createFileStorageRepository(resources).kindsByHome
  });
}
