import { defineFeature } from "@jskit-ai/kernel/server/features";
import { claimsSharedWork } from "@local/account/server-role";
import { createDatabaseReads } from "./databaseReads.js";
import { registerDriveTokenRoute } from "./driveTokenRoute.js";
import { FILE_STORAGE_FILTERS, storageColumns } from "./fileMoves.js";
import { PAGE_VERSION_FILTERS } from "./pages.js";
import { createFilesRuntime } from "./filesRuntime.js";
import { createFileTransfer } from "./fileTransfer.js";
import { INTERNET_DAY_FILTERS, INTERNET_MINUTE_FILTERS } from "./internetUsage.js";
import { MEDIA_CHECK_FILTERS } from "./mediaChecks.js";
import { registerPageRoutes } from "./pageRoutes.js";
import { PROFILE_PICTURES, profilePictureDriver } from "./profilePictures.js";
import { registerRoutes } from "./registerRoutes.js";
import { SHELL_RUN_FILTERS } from "./shellRuns.js";
import { UPLOAD_LIMIT, writeUpload } from "./uploadedFile.js";
import { createAccountFilesCleanup } from "./accountFiles.js";
import {
  fileStorageResource,
  filesKeyResource,
  internetDayResource,
  internetMinuteResource,
  mediaCheckResource,
  pageVersionResource,
  shellRunResource
} from "./tableResources.js";

/** The tables the files feature owns, with their search entries. */
export const FILES_OWNS = Object.freeze([
  { resource: fileStorageResource, searchSchema: FILE_STORAGE_FILTERS },
  filesKeyResource,
  // What a home's bot commands used of the internet, by day, and each bot's present minute (D-127).
  { resource: internetDayResource, searchSchema: INTERNET_DAY_FILTERS },
  { resource: internetMinuteResource, searchSchema: INTERNET_MINUTE_FILTERS },
  { resource: mediaCheckResource, searchSchema: MEDIA_CHECK_FILTERS },
  { resource: pageVersionResource, searchSchema: PAGE_VERSION_FILTERS },
  // A bot's commands in a chat are read by whoever may read that chat (the bots' chat rule, D-112).
  {
    resource: shellRunResource,
    searchSchema: SHELL_RUN_FILTERS,
    rowPolicy: ({ requires, ...args }) => requires.records.rules.chatBotRule(args)
  }
]);

// A bot's files, the home's files, the bots' command line on them and the pages bots write there
// (D-20, D-21, D-36, D-47, D-74), where people's profile pictures are kept (D-19), and a home's
// own storage: WebDAV, or a Google Drive account from Connect apps (D-26, D-80). A copy built on Mercbot may check every
// picture and video before it's kept or sent (`mercbot.media-check`, D-90): uploads and profile pictures on their way in,
// screenshots and the files bots save afterwards, from media_checks.
const FilesFeature = defineFeature({
  id: "mercbot.files",
  domain: "files",
  owns: FILES_OWNS,
  systemScope:
    "open each home's own file storage for its bots, move a home's files to the storage it chose and sweep the moves whose server stopped, start, beat, finish and sweep the bots' command runs, count and limit the internet they use by home and day and by bot and minute, and keep the versions of the pages bots save, which run on no request, in any home; reach the Google Drive account a home keeps its files in, as the person it belongs to; read which of a home's tables everyone in it may read, so its records' files are kept from whom the tables aren't; queue and check the pictures and videos bots save and their computers' screenshots, in every home, and tell a chat when one a bot saved there is removed; keep which files key a new files bucket uses, for every server",
  requires: {
    records: "mercbot.bots.records",
    http: "runtime.http",
    fastify: "runtime.fastify",
    uploads: "runtime.uploads",
    storage: "runtime.storage",
    integrations: "mercbot.integrations",
    notices: "mercbot.notices",
    env: "runtime.env",
    config: "runtime.config",
    meter: "mercbot.meter",
    sweeps: "mercbot.account.sweeps",
    apps: "mercbot.apps",
    events: "runtime.events",
    workspaces: "workspaces"
  },
  optional: {
    mediaCheck: "mercbot.media-check",
    // The account's sealed values, which seal each home's storage settings for its row; without them no home's own
    // storage opens.
    account: "mercbot.account"
  },
  provides: {
    files: "mercbot.files"
  },
  /**
   * @param {object} capabilities
   * @param {{ directory: object, chats: object }} capabilities.records mercbot.bots.records
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeFastify} capabilities.fastify
   * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads
   * @param {import("@jskit-ai/storage-runtime/server/types").RuntimeStorage} capabilities.storage
   * @param {import("@local/integrations/server/types").Integrations} capabilities.integrations
   * @param {import("@local/notices/server/types").Notices} capabilities.notices a chat's open pages hear of a line in it
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@jskit-ai/kernel/server/types").RuntimeConfig} capabilities.config the app's configuration, whose
   *   `webdavStorage` says whether this copy offers WebDAV storage (D-208)
   * @param {import("@local/account/server/types").Meter} capabilities.meter what the bots' commands run is recorded through (D-73)
   * @param {{ useFilesSync: (sync: object | null) => void }} capabilities.sweeps the account's sweeps, whose usage archive
   *   is kept in the files bucket when there is one (D-91)
   * @param {{ useRecordFiles: (impl: object) => void, useComputer: (impl: object) => void }} capabilities.apps
   *   mercbot.apps, whose records' files and pictures live in the home's Database files (D-130), which this feature
   *   writes, and whose scripts run programs in its sandboxes (D-146)
   * @param {import("@local/account/server/types").MediaCheck | null} capabilities.mediaCheck how a copy checks pictures and videos (D-90)
   * @param {import("@local/account/server/types").Account | null} capabilities.account whose sealed values seal homes' storage settings
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEvents} capabilities.events where account.deleting tells of a deleted account
   * @param {import("@jskit-ai/workspaces-core/server/types").WorkspacesRepository} capabilities.workspaces the homes a deleted account owned
   * @param {Record<string, any>} capabilities.resources this feature's handles
   * @param {(reason: string) => object} capabilities.systemContext
   */
  async setup({
    records, http, fastify, uploads, storage, integrations, notices, env, config, meter, sweeps, apps, mediaCheck, events, workspaces,
    account, resources, systemContext
  }) {
    const sealed = account?.sealed ?? null;
    for (const column of sealed ? storageColumns(resources.fileStorage, systemContext) : []) sealed.addColumn(column);
    const runtime = createFilesRuntime({
      resources, systemContext, env, meter, integrations, mediaCheck, config, records, notices, sealed
    });
    // Copy to… and Move to… between the places a person can open: chats and bots are the records' (D-120).
    const files = Object.freeze({ ...runtime, transfer: createFileTransfer({ files: runtime, records }) });
    sweeps.useFilesSync(files.volume.sync);
    // A deleted account's homes go with it, and so do their files on Mercbot's own storage (JSKIT's account.deleting).
    events.register(createAccountFilesCleanup({
      store: files.store,
      storageKinds: files.storageKinds,
      workspaces,
      options: Object.freeze({ context: systemContext("remove the files of the homes a deleted account owned") })
    }));
    // Records' files are read only as the apps' gate lets their reader read the records (D-130 amended 2026-12-23): every
    // way in to Database files (the file routes, a bot's file tools, its commands and computer) asks it.
    files.store.useDatabaseReads(createDatabaseReads({ gate: apps.gate, registry: apps.registry, systemContext }));
    // Records' files and pictures (D-130): written to and removed from Database files only through the apps' gate, and an
    // upload for one takes the same picture and video check as any upload (D-90). The gate checked the record of one it
    // reads (`gateChecked`).
    const gated = (homeId) => files.store.gateChecked(files.store.homePlace(homeId));
    apps.useRecordFiles({
      write: files.store.writeRecordFile,
      remove: files.store.removeRecordFile,
      real: async (homeId, virtualPath) => (await files.store.existingFile(gated(homeId), virtualPath)).real,
      receive: (stream, item, target) => writeUpload(stream, { target, media: files.media, item }),
      limit: UPLOAD_LIMIT,
      // A record's document (D-140): a web page the apps fill in, made into a PDF by the office apps.
      pdf: (homeId, html, target) => files.apps.htmlToPdf(files.store.homePlace(homeId), html, target),
      // A record's file read as text (D-143): a document, spreadsheet, presentation or PDF, by the office apps; null for
      // another kind, or where they aren't.
      text: (homeId, virtualPath) => files.apps.textOf(gated(homeId), virtualPath)
    });
    // Apps' scripts run programs on their bot's computer (D-146), in the command line's sandboxes.
    apps.useComputer(files.programs);
    registerRoutes(http, { files, records, uploads });
    // A Google Drive mount's rclone asks this server for its keys, at its own address (D-80), and so does a move's,
    // so this server carries on moves whose server stopped only once it listens.
    await registerDriveTokenRoute(fastify, files.mounts);
    fastify.addHook("onListen", () => {
      files.mounts.listening(fastify.server.address());
      // Every server, of either role, sweeps its own working copies of homes' storage: what its last run left, then
      // every few minutes those whose home's storage is gone (D-317).
      files.mounts.startSweeping().catch((error) => console.warn("Sweeping homes' working copies failed; the next sweep tries again.", error?.message));
      // What this server writes in its copy of the files bucket goes there every few seconds too (D-91), its computers'
      // files on a computers server (D-131).
      if (files.volume.kind === "bucket") files.volume.startSyncing();
      // Moves and the checks waiting are the web servers' (D-131).
      if (!claimsSharedWork(env)) return;
      files.moves.startSweeping();
      // Every web server checks the pictures and videos waiting for a check (D-15), with a copy that checks them.
      files.media.startSweeping();
    });
    registerPageRoutes(http, { pages: files.pages, directory: records.directory });
    // JSKIT's profile pictures go on the shared volume, from wherever JSKIT's storage kept them.
    const earlier = storage.getMount().driver;
    storage.mount(PROFILE_PICTURES, profilePictureDriver({
      folder: files.store.profilePicturesFolder,
      saved: files.store.settleProfilePicture,
      exists: files.store.profilePictureExists,
      earlier,
      media: files.media
    }));
    return { files };
  },
  // Shutting down (D-19): every save reaches people's own storage before the mounts close.
  async shutdown(_dependencies, { outputs }) {
    // Moves running here stop where they are; another server carries them on (D-80).
    await outputs.files.moves.stopAll();
    // Media checks this server took go to another once their lease runs out (D-90).
    await outputs.files.media.stop();
    // What a key renewal began to look at in a home's Google Drive is kept before the database closes.
    await outputs.files.storage.drain();
    await outputs.files.programs.drain();
    await outputs.files.shell.drain();
    await outputs.files.mounts.closeAll();
    // Everything written here reaches the files bucket before the server stops (D-19, D-91).
    if (outputs.files.volume.kind === "bucket") await outputs.files.volume.stop();
  }
});

export { FilesFeature };
