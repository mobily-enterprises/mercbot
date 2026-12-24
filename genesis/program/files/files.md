# Bots' files and office apps

Bots make and change documents, spreadsheets, presentations and PDFs with the
ArtCraft office apps, without a window, and the person gets each saved file as a
card in the chat with a viewer and a download (D-20, D-21).

## Sources

- Main: `packages/files/src/server/FilesFeature.js`
- `packages/files/src/server/filesRuntime.js`
- `packages/files/src/server/registerRoutes.js`
- `packages/files/src/server/sheetPreview.js`
- `packages/files/src/server/types.js`
- `packages/files/src/server/fileStore.js`
- `packages/files/src/server/recordFileStore.js`
- `packages/files/src/server/fileTransfer.js`
- `packages/files/src/server/fileCopies.js`
- `packages/files/src/server/filesVolume.js`
- `packages/files/src/server/filesImport.js`
- `packages/files/src/server/s3Bucket.js`
- `packages/files/src/server/filesCipher.js`
- `packages/files/src/server/syncedTree.js`
- `packages/files/src/server/profilePictures.js`
- `packages/files/src/server/officeApps.js`
- `packages/files/src/server/mcpClient.js`
- `packages/files/src/server/remoteMounts.js`
- `packages/files/src/server/storageSettings.js`
- `packages/files/src/server/fileMoves.js`
- `packages/files/src/server/fileStorageRepository.js`
- `packages/files/src/server/driveStorage.js`
- `packages/files/src/server/driveTokenRoute.js`
- `packages/files/src/server/ownMachine.js`
- `packages/files/src/server/mediaChecks.js`
- `packages/files/src/server/uploadedFile.js`
- `packages/files/src/server/accountFiles.js`
- `packages/files/src/server/chatArchived.js`
- `migrations/20261117120000_media_checks.cjs`
- `migrations/20261113120000_baseline.cjs`
- `src/components/mercbot/MercbotSettingsFiles.vue`
- `packages/files/package.json`
- `config/public.js`
- `config/extensions.js`
- `scripts/install-tools.sh`
- `scripts/tools-store.sh`
- `scripts/serve.sh`
- `scripts/namespace.sh`
- `scripts/hosting/vibe64.sh`
- `src/components/mercbot/filesApi.js`
- `src/components/mercbot/serverAddress.js`
- `src/components/mercbot/storageNotices.js`
- `src/components/mercbot/MercbotFileViewer.vue`
- `src/components/mercbot/useViewerFocus.js`
- `src/components/mercbot/useEscapeToClose.js`
- `src/components/files/FileBrowser.vue`
- `src/components/files/FileBrowser.css`
- `src/components/files/MercbotPlacePicker.vue`
- `src/components/files/filePlaces.js`
- `src/components/files/useFileTransfer.js`
- `src/components/files/HomeFiles.vue`
- `src/components/files/MercbotFilesEntry.vue`
- `src/pages/w/[workspaceSlug]/files/index.vue`
- `packages/files/src/server/computerFolders.js`
- `packages/files/src/server/tableResources.js`
- `packages/files/src/server/programEnv.js`

## Public contract

The `mercbot.files` capability gives `store`, `apps`, `mounts`, `shell` (the bots' command
line, see `shell.md`), `pages` (the pages bots write, see `pages.md`) and `storageKinds(workspaceIds, options)`: where
each of a batch of homes keeps its files (`mercbot`, `webdav`, `drive`; a home with no row keeps them in Mercbot's own storage), in
one statement over every home the options reach. The runtime also gives `volume` (`filesVolume.js`): where Mercbot's own
files are kept.

- Mercbot's own files are kept in an S3 bucket every server shares (D-91), when `MERCBOT_FILES_S3_BUCKET`,
  `_REGION`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` and `MERCBOT_FILES_PASSPHRASE` are all set (`_ENDPOINT`, AWS's
  for the region by default, and `_PREFIX`, a folder of the bucket every key goes under, are optional). Each server
  works on a copy of what it uses in its files folder (`MERCBOT_FILES_DIR`, else `<data folder>/files`; `filesFolder`
  in `@local/account/data-folder`), kept in step with the bucket by a synced tree (`syncedTree.js`): a folder is pulled
  before it's read (again once its last pull is a second old, at once when a file asked for isn't there), and what
  changed here is pushed when it's settled (`store.settle(home)`, `settleRuns`, `settleComputer`,
  `settleProfilePicture`, `settlePrivate`), every 5 seconds once the server listens (`volume.startSyncing`), and when
  it stops (`volume.stop`). The bucket is the truth: a change here not yet pushed wins at the next pull, and between
  servers the last pushed wins; a folder is an empty object named with a trailing `/`; links stay on their server.
  Objects are addressed path-style (`<endpoint>/<bucket>/<key>`) and signed with aws4fetch (`s3Bucket.js`), and each
  file is sealed before it leaves (`filesCipher.js`: AES-256-GCM in 64 KiB pieces, a key per object made from the
  files key). The files key is kept in the bucket as `.mercbot-files`, sealed with a key made from the passphrase
  (scrypt): a server that finds none makes one and offers it to the database (`files_keys`, one row a bucket), which
  keeps the first offer; every server writes and uses the kept one, so servers starting together use one key on any S3
  store, with no conditional write (some stores refuse If-None-Match, 501). The files folder is the server's own: it's
  emptied when the server starts using it, and one holding files Mercbot didn't put there keeps the bucket off; such a
  folder is brought into the bucket with `npm run files:import -- <folder> [--write]` (`filesImport.js`: a dry run
  unless `--write`, each missing file sealed with the bucket's key, `bucketFilesKey`, one with the same opened contents
  skipped, a different one a clash, never overwritten, exit 1), then emptied or moved aside by hand. The
  bucket is unavailable (503 `files_unavailable`) until its key opens; a failure is logged and tried again after
  30 seconds. With any setting missing, files are in the files folder itself: `MERCBOT_FILES_DIR`, a folder the host
  shares between servers, which must hold a `.mercbot-files` marker, or `.data/files` when it isn't set.
  Files belong to a home (D-36, D-47, D-112), in three kinds of folder:
  `homes/<home>/chats/<chat>/` (`/files/chat`, one chat's, for whoever can open it, R6),
  `homes/<home>/bots/<bot>/everyone/` (`/files/bot`, one bot's, in every chat it's in and for everyone in the home:
  its Knowledge files and pages) and `homes/<home>/shared/` (`/files/shared`, the whole home's). A place is
  `store.placeFor({homeId, chatId, chatKind, botId?})` (a chat's files, with its bot's when a bot works there),
  `store.botPlace({homeId, botId})` (a bot's own folder and the home's) or `store.homePlace(homeId)` (the home's folder
  alone). What a bot makes in a chat belongs to that chat (D13): in a Private chat, or one whose kind isn't given, the
  place only reads `/files/bot` and `/files/shared`, in the store and in every sandbox (403
  `files_wider_needs_card`: "This is a private chat, so its bots only read …"), unless it is widened
  (`store.widened(place)`): what a person does themselves (the file routes) or a card a person tapped, never the bot
  alone; only server code can mark a place so. Work another bot asked for (D-46) has the store's `asked(place)`, which
  only reads `/files/chat` and `/files/shared`, as that work's commands do, in the store and in the command and office-app
  sandboxes (403
  `files_asked_only_reads`, `params.folder`: "This is work another bot asked for, so you only read /files/chat: nothing
  was changed there. Do the job without changing it, or say what's needed."), and writes `/files/bot` as the chat allows
  (D-112 amended 2026-12-12). The chat's computer is the exception the owner accepted: its desktop binds `/files/chat`
  writable for every turn, so its browser's downloads land in `/files/chat/Downloads` in asked work too (D-112). `store.removeChatFolder(homeId, chatId)` removes a deleted chat's
  folder. When an account is deleted (JSKIT's `account.deleting`, once every package agreed), the homes the person
  owns, which go with it, are emptied from Mercbot's own storage; a home kept in the person's own Google Drive or
  WebDAV keeps its files there (`accountFiles.js`, two reads whatever the number of homes), and the servers' working
  copies of it go at their next sweep, its row gone with it (below, D-317). While Mercbot's own storage can't be reached
  and such a home exists, the deletion is refused (503 `files_unavailable`: "Your homes' files can't be removed right
  now, so your account wasn't deleted. Try again in a few minutes."), at JSKIT's `account.deletion-check`, before any
  package removes anything, and again at `account.deleting`: nothing could find those files once the homes' rows go. **Database files** (D-130): `homes/<home>/db/` (`/files/db`) is in every place and always read-only, by
  people, bots' file tools and office apps (403 `files_db_protected`: "Database files belong to their table's records:
  copy one out instead of moving it."); it is never a Move-to destination, and moving one out is refused.
  **A record's files are read as the record is** (D-130 amended 2026-12-23, `databaseReads.js`, which FilesFeature plugs
  in with `store.useDatabaseReads`): before the store opens, lists or copies anything under `/files/db/tables`
  (`existingEntry`, `existingFiles`, `folderAt` and `listFolder`, `list`) it asks the apps' data gate as the place's
  reader. Only server code names one, as with `widened`: `store.readsAs(place, reader)`, the reader a function answering
  the gate's ctx; the file routes' `placeOf` and Copy to…'s places (`fileTransfer.js` `resolve`) read as the caller, a
  bot's tools as its data tools read (`botTools.js`, `botGateCtx` with everyone who can open the chat, so a private
  table only when all of them may read it); `store.gateChecked(place)` marks the apps' own reads of a record's file
  (`useRecordFiles`' `real` and `text`), which their gate checked already; a place with no reader reads only the tables
  everyone in the home reads. A table the reader can't read is the gate's 403 `apps_table_private`, another person's
  record of a personal table (D-145) a file that isn't there (404 `files_file_gone`), and listings leave both out,
  the walk never going into a table or record the reader can't read, so the walk's 5,000-file cap never leaves out the
  reader's own files (`readsOf`: for one call of the store's, one gate ctx, each table looked up once, a personal
  table's named records in one `getMany`); a folder whose name no table
  could have is a file that isn't there. A folder taken whole (Copy to… of a table's folder, or of all of them)
  needs every record in it to be the reader's: a personal table's is 403 `files_db_not_whole` ("<Table> is each person's
  own: copy your own record's file instead."), and all tables' folder while any table is hidden from them the same
  code ("Some of these tables' files aren't everyone's: copy each record's file you need instead."). Sandboxes take
  their folders from `store.sandboxFolders(place)` (`prepare`'s, with `dbHidden`: every personal table, each private
  table the reader can't read, and any folder no live table has, each made first so a later record's file lands under
  the cover), and `gvisor.js` `databaseMounts` mounts `/files/db` read-only with an empty read-only tmpfs over each of
  those tables; folders without `dbHidden` (`prepare` alone), or with a folder to hide that no table could have (which no cover's
  path can name), get no `/files/db` at all. Bots' commands and sessions
  (`shell.md`), the office apps and a computer's desktop (`computer/bot-computer.md`) are all given them so. Only the
  apps' data gate writes there, through the writer the files
  feature plugs into apps at start (`recordFileStore.js`: `writeRecordFile` to `tables/<table>/<record>/<field>/<name>`,
  a taken name numbered, the name without folders, control or text-direction characters or leading dots, and at most
  200 bytes with its extension kept, and `removeRecordFile` only inside `tables/`). The file browser lists it as **Database files**,
  locked: open, download and Copy to… only, and a drag out copies; it shows only the tables and records the person
  may read. A configured folder without the marker is unavailable, so files
  never land on one server's own disk. What writes into the files folder outside the store (the
  usage archive, D-73) reaches the bucket through the working copy the files feature hands the account's sweeps (`files.volume.sync`, `useFilesSync`).
- People's profile pictures (D-19) are kept with the bots' files, in `profile-pictures/<user>/avatar`
  (`store.profilePicturesFolder(user)`, which pulls that person's folder first; unavailable like the rest), and
  pushed once written or removed (`settleProfilePicture`). JSKIT's users
  package keeps them in its runtime storage under `users/avatars`; the files feature mounts
  `profilePictureDriver` there (`profilePictures.js`), so JSKIT's own folder (`data/storage`, or
  `JSKIT_STORAGE_FS_BASE_PATH`) no longer holds them. Each is written whole and then renamed. A picture
  still in JSKIT's folder from before is moved over the first time that server reads it,
  linked in only where there's none yet, so a picture saved meanwhile through any server stays;
  removing a picture removes both copies.
- A copy built on Mercbot may keep files of its own where nothing serves them (D-90): `store.privateFolder(name)`
  makes and answers `<files folder>/<name>` (mode 700, pulled from the bucket first; `store.settlePrivate(name)` sends
  what's written there), beside the store's own folders and outside every place, so no route
  serves it and no sandbox mounts it. `name` is 3 to 41 lowercase letters, digits and hyphens, starting with a letter,
  and not one the store uses (`homes`, `runs`, `rooms`, `work`, `profile-pictures`, `usage-archive`); while the files
  aren't available it answers 503 `files_unavailable`.
- **Checking pictures and videos (D-90):** a copy built on Mercbot may provide `mercbot.media-check` (`MediaCheck`,
  `@local/account/server/types`), which the files feature reads and gives on as `files.media` (`mediaChecks.js`):
  `check` and `checkText` (the guard of `@local/account/media-check`, which sniffs a file's first bytes, passes
  only pictures and videos to the checker, and counts a failure as `unavailable`), `screenshotLater`, `filesLater`,
  `remove`, `sweep`, `startSweeping` and `stop`. Mercbot has none: everything is allowed and nothing is queued. With
  one, an upload (`uploadedFile.js` `writeUpload`) and a new profile picture are checked before they're written;
  refused, the upload route answers 422 `media_blocked` or 503 `media_check_unavailable` with `{error, code}`, and
  JSKIT's avatar route the same `FilesError`. An upload's check gets the place the route writes to (a chat's, a bot's
  or the home's) as the item's `place`, and a saved file's the place in its
  row; every other origin's is null. The screenshots a bot's reply shows (the last four under it and a hand-over
  card's) and the files a bot's turn saves are checked afterwards, every file a command changes included: a
  command's `changed` names its newest 50, so the shell queues the rest itself from `store.changedSince(place,
  since)` (every file, hidden ones too, newest first, without `list`'s limits, Database files left out, which a command
  only reads and whose files were checked on their way in; read only with a checker, or by the shell past a folder
  `list` stopped in, `shell.md`), and all of them once the
  command runs on after its turn. Each picture or video among them gets a `media_checks` row (`{workspaceId, origin,
  place, path, chatBotId, userId, conversationId, attempts, checkAfter}`; a screenshot's computer is its chat's
  (D-197), so its row and its check name it as `conversationId`), a shown screenshot's once its reply's turn is
  over (botTools.js `close`, after it was written) and taken 30 seconds later, a turn's once its saves are settled;
  a screenshot nobody is shown is never queued. Every server sweeps once it listens, when the first waiting row falls
  due (it reads `min(check_after)` and sleeps until then, at most a minute; a server that queues rows sends the
  `media-checks` notice, which has every server look again at once, D-222): one transaction claims up to 25 due rows (`SKIP LOCKED`) and holds them five minutes; they're checked three at a time,
  each file read once as the store opened and checked it (never by its path, never waiting on a pipe swapped in, so one
  a bot's command replaced meanwhile is gone rather than stalling later checks), and the rows done go in one statement. A blocked file is removed (a file through `existingFile(…, {writing:
  true})`, so it waits while the home's files move, D-80); one that can't be checked now waits a minute, then twice as long each time, up to 30 minutes;
  a file gone, or no longer a picture or video, leaves the queue; one over 100 MB is removed unchecked. A saved file
  removed leaves one of Mercbot's lines in its chat naming it and why (`records.messages.appendLines`, a home's in
  one statement), and the chat's people hear of it (`notices`); a failure there only warns. Shutdown
  stops the sweep; rows this server held go to another once their hold ends. A copy whose own review later judges a
  file its check allowed removes it with `remove({origin, place, path, conversationId, workspaceId})`, as the check
  gave them: an upload's or a saved file's from its place as the sweep does (`existingFile(…, {writing: true})`,
  then `store.settle(place.homeId)`), a screenshot's from its computer's folder (`store.computerFile`, then
  `store.settleComputer`), answering `"removed"` or `"gone"`; any other origin answers `"not_kept_here"` and does
  nothing. A path outside the place is refused (`files_path_outside`), as are a place missing or in another home
  than the item's (`media_place_invalid`) and a name or computer that isn't a screenshot's
  (`media_screenshot_invalid`), each a 400 `FilesError`.
- `store.prepare(place)` answers the place's real folders, `{chat, bot, shared, db, readOnly, askedReads}` (`chat` and
  `bot` null when the place has none; `readOnly` the ones it may only read, always `db`; `askedReads` those of them an
  `asked` place only reads, `chat` and `shared`, else none); `store.sandboxFolders(place)` the same with `dbHidden`,
  the Database files tables a sandbox covers (above), which every sandbox takes its folders from. `resolve`, `existingFile`,
  `list(place)` (the files of each folder and its sub-folders, newest first, `{chat?, bot?,
  shared, left, partial}`: each folder's newest 300 files, and in `left` how many older ones each
  longer folder has; a folder's walk stops at 5,000 files, so listings stay cheap on every turn
  and command, and `partial` names the folders it stopped in; the three folders are walked at
  once, and each folder's files are looked at 32 at a time), `listFolder(place, folder)` (what
  is directly in one folder, for the file browser: `{path, entries, left, partial}`, its
  sub-folders as `{path, folder: true}` by name, then its newest 300 files; `left` counts its
  older files, only its first 5,000 files and its first 5,000 sub-folders by name are read, so files never crowd a
  sub-folder out of Copy to… and Move to…, and `partial` says it has more of either; a folder
  that isn't there is empty; with `{q}` (Find) only the entries whose name has it, in any case, are kept, chosen from
  the whole folder before the 5,000 and newest-300 cuts, so only the matches are looked at and `left` counts the
  matches left out), `move`
  (files and folders, between any of the folders, never over a file or a folder into itself),
  `remove` (a file or an empty folder: 409 `files_folder_not_empty`, "That folder isn't empty. Move or delete what's in
  it first.") and `makeFolder` only reach the place's folders, a name already there refused with 409
  `files_destination_taken` naming it ("There's already a file or folder called <name> there. Choose another name.");
  `existingFile` also checks the link-free real path, and every write (`resolve` for writing) is refused unless its
  link-free path is in a folder the place may change, so a link a bot's command made (`/files/shared/x` → `../db`)
  never leads a change into Database files or a folder a private chat only reads.
  A file's bytes are read from the file opened, and the file opened is checked, not its path (`openFound`, `openFile`,
  `withFile`, `readFound`, `readBytes`: its `/proc/self/fd` link must be in the place's folders), because a bot's command
  can swap a folder on the way for a link between a check and a read: downloads, previews, ticks, page files and copies,
  attachments, the share card, Knowledge and `read_file` all read that way, never more than their limit however the
  file grows. Changes are held to it too: a removal, a move, a write, a new folder, an upload, a page saved or ticked,
  Copy to… and Move to…, a blocked file removed and a pull into a working copy (`syncedTree.js`) act through the folder
  opened (`/proc/self/fd/<n>/<name>`) once that folder's own link is checked to be in the place's folders and one the
  place may change (`openFolderIn`, behind the store's `write`, `openFolder`, `remove`, `move` and `transfer`); a file
  written over is opened and checked before it's emptied, and a new one is made only where nothing is. A copy opens each
  file and folder it copies without following a link at its name, leaving one out. A push from a working copy sends
  each file as opened in its folder opened and checked (`syncedTree.js` `pushNow`: `O_NOFOLLOW`, never waiting on a
  pipe, sent by its `/proc/<pid>/fd/<n>` path), never by its path, so a folder swapped for a link once the walk found it
  sends nothing from where the link leads; rclone, another program, is sent a copy made from the opened file in the
  tree's temporary folder beside the home's (`remoteMounts.js` `rcloneRemote` `upload`).
- Everything the office apps run is in the bots' gVisor sandbox (D-49), through
  `gvisorProcess` in `shell.js`: the toolbox, no network at all (unlike commands, which have a gateway, D-126), the
  place's folders (`noexec`) and the shell's limits. Without gVisor, the toolbox or the apps, `apps.available()` is false and nothing
  runs.
- `apps.session(place)` starts each app (`word`, `sheet`, `slides`, `pdf`) on first use, as
  `<app>-cli mcp` in its own sandbox, reads its tools page after page (`tools/list`'s `nextCursor`, at most 50 pages),
  and keeps its open documents until `close()`, which also removes the sandbox.
- `apps.pagesOf` turns a file into PNGs of its first 20 pages in one sandbox run, and `apps.textOf`
  reads a document's text; both see the folders read-only and write only to a scratch `/out`. A record's file in
  Database files is opened as the place's reader may and copied into that `/out` first (`officeApps.js` `givenIn`), as
  the sandbox may not hold its table (D-130 amended 2026-12-23), so its person still previews and reads their own. The records' plug-in
  (`apps.useRecordFiles`) carries `textOf` as `text`, how an app's script reads a record's file (D-143).
  `apps.chartImage` draws a chart into the folders; `apps.voiceMemo` runs Piper (mounted at
  `/opt/piper`) on the text, into the folders. What a sandbox wrote in `/out` (pages' pictures, a record's document) is
  read only as a regular file opened without following a link, at most 20 MB a page and 100 MB a document
  (`withOutput`, `OUTPUT_BYTES`), and a voice memo through the file store, opened and checked, at most 32 MB, so a link
  swapped in while it was made is refused.
- `appFor(path)` names the app that opens a file, and `appIcon(app)` its icon. On a computer's
  desktop the apps run in its desktop sandbox (`computer/bot-computer.md`).

- **Nothing mounts (D-91):** the bucket is reached over HTTP and people's storage through
  rclone's remote control, so no host is asked for FUSE. `serve.sh` and `npm run develop` still
  run Mercbot through `scripts/namespace.sh`, in a user and mount namespace of its own, for its
  sandboxes (D-68).

- A home may keep its files in its own WebDAV storage instead (D-26): the home's
  `file_storage` row holds the choice, sealed for the home's row by the account's sealed values (`fileMoves.js`
  `STORAGE_AT`: its settings, and a move's target and source, each bound to the home; `storageColumns` adds them to the
  account's re-seal upkeep; without a key keeper 503 `files_storage_vault_key_missing`). `storage.folder`
  starts the home's `rclone rcd` (`remoteMounts`: rclone's remote control on a private
  socket, its settings from the environment, no mount) and answers `{dir, tree}`: the
  home's folders are a working copy in `<data folder>/mounts/<home>` (emptied when it
  starts; still called the home's mount; fetched files wait beside it in `<home>.mbsync`), a synced tree whose remote
  is that rclone (`operations/list`, `copyfile`, `deletefile`, `mkdir`, `rmdir`), pulled before
  they're read and pushed every 2 seconds. `store.settle(home)` waits
  until what changed there has reached the storage (at most 30 s); a reply that saved
  files waits for it before it's done, and shutdown settles every home's copy.
  The copy never outlives its use on that server (D-317; `<data folder>/mounts` is the server's own, as its files
  folder is with a bucket): `mounts.stop` removes it once its rclones have exited (shutdown's `closeAll`, a move's end,
  a switch without the files, other settings), after settling unless the storage is gone; and every server, web or
  computers, sweeps its copies (`mounts.startSweeping`, from FilesFeature's `onListen`): at once, removing whatever an
  earlier run left, then every 4 minutes, asking `storage.kept` which of the homes it holds still keep their files
  where its mounts reach (the home's row there, the same place by `samePlace`, and a Google Drive's account still
  there, signed in or needing signing in again for less than 24 hours: `drive.stillThere`, `integrations.accountsThere`,
  which answers each account's `signedOutAt`, stamped by a trigger on `plugin_accounts` whenever its status changes and
  null while it's connected; `storage.kept` compares it with its `now`; two reads whatever the number of mounts).
  The others are stopped without settling (their saves have nowhere to go) and their copies removed, awake or asleep,
  as is any copy no mount here holds (an rclone that ended on its own). So a copy goes within 4 minutes of its home
  being deleted (its `file_storage` row goes with it), its Google Drive account going (every way through
  `connections.withdraw`, or an account deletion's cascade) or another place being chosen, on every server that has
  one; a sweep that can't read the database keeps the copies in use until the next. A Drive that only needs signing
  in again keeps its copy, with the saves waiting there (D-80), for 24 hours from when its account started needing it;
  the first sweep after that removes the copy and those saves with it, as D-80's "saves lost with their machine"
  accepts (Settings → File storage and help/files.md say so). A use of a home whose mount is stopping waits for the
  stop and starts a fresh copy; a removal under way holds the home's next start.
  Any address may be chosen, private and local ones too (a home's NAS). A copy built on Mercbot that serves many people
  keeps it on the public internet (D-208, amended): `webdavStorage: { privateAddresses: false }` in
  `config/extensions.js` (`storageSettings` `webdavPrivate`) refuses an address that is, or whose name resolves to, a
  private, loopback or link-local one (400 `files_storage_webdav_private`) before it is reached; the copy's rclone
  resolves the name again when it connects, through a gateway of its own (`remoteMounts.js` `reach`): on loopback
  with a key, or, on a server listening on a Unix socket (D-268), a socket rclone dials in place of the storage
  (`unix_socket`) that connects only to the storage's own host and port, so no TCP port is bound. A Google Drive
  opens there too, with no key address: its rclone is handed the account's key in its environment, a new rclone with
  the fresh key takes its place in each key's last minute once it answers (the old one finishing its calls; the
  working copy, which reads and saves use, is never touched by a swap: D-268, amended 2026-12-08), the key is read again
  every few minutes, and a move's rclone runs until just before its key runs out and again with a fresh one
  (`remoteMounts.js` `swap`, `transfer`; D-268). It can also turn WebDAV storage off (D-208): `webdavStorage: { enabled: false }` in `config/extensions.js`, merged into `config/public.js`
  (`webdavStorage`, on in Mercbot), which FilesFeature reads from `runtime.config` (`storageSettings` `webdav`). Off,
  choosing it is refused before its address is reached, and Settings → File storage doesn't offer it; a home already on it
  keeps its files there, its bots using them, until it chooses another place, and Settings → File storage shows it as its
  choice, "no longer offered", with no settings to change.

- Or in a Google Drive account connected in Connect accounts (D-26, D-80; `driveStorage`):
  one of the home's (`google-drive` plugin), as every account is (D-111). Choosing it
  makes one folder, `Mercbot – <home>` (`Mercbot` for a home without a name), at the top of that Drive through
  Drive's own API (v3), and the move copies only the home's files into it; Files shows only that folder. Settings → File
  storage says so beforehand ("Mercbot makes a folder named “Mercbot – <home>” at the top of that Drive and moves this
  home's files into it. Files shows only that folder; the rest of your Drive stays as it is.", the home's name from
  `useHomes` as `prepare` names it; `tests/client/filesSettingsWebdav.vitest.js`). The connection itself reaches the
  whole Drive (scope `drive`), which connecting it says (`connectingWords`, `genesis/program/integrations/connect-apps.md`).
  It saves `{accountId, userId, label, folderId, folderName,
  driveFolders}` sealed. `driveFolders` (the folders Mercbot made for the home, by
  account) stays whatever the home chooses next, in a row of kind `mercbot` when
  nothing else is kept, so the same account chosen again reuses its folder while
  it's there and not in the bin; only a folder that's gone (404) or in the bin is
  made again. `userId` is whose account it is: the home's jobs reach it as that
  person (`forWorkspaceUser`). rclone's Drive backend reaches that folder
  (`root_folder_id`, scope `drive`) through the home's `rclone rcd`, as for WebDAV, and asks this server for
  each key at `POST /api/files/drive-token` (`driveTokenRoute`), on the server's
  own port (D-68): a form with a random key of that mount as its refresh key,
  answered only for this machine's own connections that came through no proxy
  (`ownMachine.js`, shared with the browsers' bridge; 403 `access_denied`
  otherwise). The answer is a token endpoint's: the account's key from
  `integrations.connections.accessToken`, while that Drive and folder are still
  the home's choice (`storage.driveKey`), with `expires_in` at most 60 s; each
  mount keeps what it was given and asks `storage.driveKey` again every 240 s, or
  when the key has less than two minutes left, so a mount follows the account and
  the home's choice within minutes; `400 invalid_grant` once the
  account needs signing in again or was removed, or the home keeps its files
  elsewhere (a mount another server kept), `503` otherwise. The account's
  refresh key never leaves Mercbot. rclone asks for a key only once its own runs
  out, even when Drive turns it down: the mount reads rclone's log (stderr, kept
  nowhere) and its answers for Drive's 401 and asks `storage.driveKey(…, {refused})` at once
  (`remoteMounts.keyRefused`), once per key, under the account's row lock
  (`connections.accessToken`), so a refused renewal signs the account out within
  seconds; a renewal that fails otherwise waits 15 s before the next, doubling to
  5 minutes. Until a renewal works or the account is signed in again (the mount
  was refused a key for good, or Drive turned its key down and the renewal
  failed), the mount's saves can't arrive, so `store.settle` and shutdown don't
  wait for them; they stay in the home's copy here and go with a later push. `storage.folder` refuses a Drive whose
  account needs signing in again (409 `files_storage_sign_in_again`) or was
  removed (409 `files_storage_drive_gone`) before starting it, and the bots'
  recent-files note says so. A home's own storage that answers its folders with an
  error (WebDAV offline, a Drive key turned down, its rclone gone) is 503
  `files_storage_not_answering`, after `storage.explain` waits up to 1.5 s for that
  home's mount here to renew a turned-down key and answers 409
  `files_storage_sign_in_again` instead when Google refused it. Mercbot looks at
  the Drive (`drive.look`: Mercbot's folder's `trashed`, and `about`'s
  `storageQuota`, two calls) when Settings → File storage opens (`GET …/files/storage?fresh=1`)
  or saves, and after each renewal of the home's key (about hourly, in the
  background), never for a file; it keeps what it saw in `file_storage.drive_look`
  (`{folderId, folder: here|bin|missing, used, limit, at}`, nothing secret), told
  only while `folderId` is still the home's folder. Outside staging and production only,
  `MERCBOT_TEST_GOOGLE_DRIVE_URL`, `_PROXY` and `_CA` name the stand-in Drive
  (`tests/support/fakeDrive.mjs`), which the Test Preview starts.

- Choosing another place moves every file there first (D-80, `fileMoves`). `storage.choose` saves at once only the
  same place again, or `withoutFiles` when the files can't be read where they are (`unreadable`: a Drive to sign in
  again, removed or whose folder was deleted, WebDAV not answering; 409 `files_storage_move_needed` when they can).
  Otherwise it refuses unreadable files (409 `files_storage_source_unreadable`) or starts a move (`moves.start`): under
  the home's `file_storage` row lock (made first, kind `mercbot`, if the home has none) it refuses one already going
  (409 `files_storage_move_going`) and writes `move` (`{id, stage, from, to, target, startedAt, startedBy, files,
  bytes, filesDone, bytesDone, copied}`, `target` the new settings sealed), `move_status` `running`, an expired
  `move_lease_until` and `move_cancel` false. A server claims it under the same lock when its lease ran out
  (`moveLeaseExpired`), sets `move_claim` and a 60-second lease, and beats every 10 s, writing the progress; another
  server's sweep (`startSweeping`: it reads the first move lease's end and looks then, at most a minute later, D-222) takes over a move whose lease ran out. The move: the
  `whenStarting` listeners (the computer feature puts the home's awake computers to sleep), 15 s for saves still on
  their way from other servers' copies when the files are in a Drive or WebDAV, a Drive source's folder out of the
  bin, then rclone (`mounts.transfer`: one run with `src:`/`dst:` remotes from the environment, Drive keys asked of
  this server like a mount's, its JSON stats as progress) `size`, `sync` (`--ignore-times` the first time,
  `--checksum` after, `--create-empty-src-dirs`, `--drive-stop-on-upload-limit`), the home's commands that started
  before the move waited for (stage `commands`, `runs.runningBefore`, at most 31 minutes) and what they changed
  copied again, then up to three rounds of `size` on both sides plus `check`, copying again when they differ. The
  switch writes the new kind and settings and `move_status` `switched` under the row lock while the claim holds and
  nobody cancelled; cleaning up puts a Drive source's folder in its bin
  (`drive.trash`), deletes Mercbot's own folder (`store.ownFolder`), stops the mount and ends `done`, dropping the
  sealed settings. Cancelled (`DELETE …/files/storage/move`, `move_cancel`) or failed, it ends `cancelled` or
  `failed` with a plain `error` and `sourceUnreadable`, the home unchanged, its partial copy in the Drive's bin or
  deleted from Mercbot's storage. While `move_status` is `running`, `storage.folder` refuses everything but reading
  (409 `files_storage_moving`): `store.prepare`, `resolve`, `move`, `remove`, `makeFolder` and
  `existingFile(…, {writing: true})` write, while listings, `existingFile`, previews and `textOf` read; a command
  started meanwhile is refused with that reason, and a computer woken meanwhile opens without the home's folders.
  `storage.heldInTheirDrive(home, user)` answers whether a Google Drive account that person added holds the home's
  files (`{account, moving, into}`, `into` while they move into it), else null: their accounts go when they leave
  the home (D-111), so the files would go with them. Mercbot's own pages remove no one from a home;
  a copy built on Mercbot that lets people be removed refuses while this answers.

Routes, all under `/api/w/:workspaceSlug/files`, name their place in the query (`registerRoutes.js` `placeOf`):
`?chat=` the chat's folder, `?bot=` the bot's, both a bot in that chat, always with the home's; without either, the
home's folder alone. A chat the caller can't open, a bot not in the home or not in that chat is 404
`files_place_not_found` ("That chat or bot isn't here."). What a person does here is their own doing, so a Private
chat's wider folders take it (the place is widened, D13), and its Database files are read as the caller
(`store.readsAs`, D-130 amended 2026-12-23). A chat's files change only by one of its people (`seated`,
`records.chats.isPerson`): an upload, move, new folder, delete or checklist tick naming a chat (`?chat=`, or `?bot=`
in a chat) by someone who reads a public room without joining it is 403 `bots_chat_join_first` ("Join this room to
change its files."), as writing there is (D-74 amended 2026-12-23). The page names the chat in every address (`filesApi.js`
through `chatPlace.js` `placeQuery`), and `path` is a bot path (`/files/chat/…`, `/files/bot/…`, `/files/shared/…`):

- `GET …/files?folder=[&q=]` lists one of the place's folders (`listFolder`; `q`, Find's words, at most 200
  characters, searches the whole folder on the server), which Copy to… and Move to… read one folder at a time too, as
  the browser does (`MercbotPlacePicker.vue`); `POST …/files/move
  {from, to}` (moving and renaming inside one place), `POST …/files/folder {path}` and `DELETE …/files?path=` change
  them. An archived chat's files are read and downloaded, never written: an upload, move, new folder, delete or
  checklist tick naming it answers 409 `bots_chat_archived` ("This chat is archived. Unarchive it to continue.").
- `POST …/files/check {path, line, checked}` ticks a checklist item of an older Markdown page (`.md`, else 400
  `files_checklist_not_page`; a line that is no longer an item 409 `files_checklist_item_changed`). The page is written
  only while it is as the tick read it (`fileStore.js` `rewriteIfUnchanged`), so a bot's save or another tick landing
  meanwhile, on any server (D-15), is kept and the tick made on it; after 3 tries it answers 409 `files_page_changed`,
  "The page changed while it was being ticked. Try again.".

Two routes name their places in the body instead (`fileTransfer.js`, D-120), each place
`{kind: "home"} | {kind: "bot", botId} | {kind: "chat", chatId}`, resolved with the caller's rights to open it, as
`placeOf` reads them (404 `files_place_not_found` for one they can't open, a bot of another home or an id that isn't
one; a chat's place is widened, the person's own doing, and its Database files read as the caller, `resolve`):

- `GET …/files/places` answers `{places, more}`: `{kind: "home", label: "Home files"}`, then every bot of the home that
  isn't archived, in id order (`{kind: "bot", botId, name, color, shape, main}`), then the newest 30 chats the person
  can open, newest made first (`{kind: "chat", chatId, title, private, direct: "bot" | "person" | null, archived}`):
  their own, hidden and archived ones too, and the public rooms they aren't in, a direct chat titled by its other side;
  `more` says they have older ones. `?q=` answers only the chats named so, found on the server among all of them (a
  room's title, a direct chat's bot or person, in any case), for Find a room or chat; `?chat=<id>` adds that chat after
  the newest when it's older and they can open it (the one the Files page's address names, 2026-12-11). Three reads
  (the bots, `directory.openableChats`, the other people's names) whatever the number of chats, and the named chat's
  own.
- `POST …/files/transfer {mode: "copy" | "move", from: {place, path}, to: {place, folder}, confirmed?}` copies or moves
  a file or a whole folder and answers `{path}`, the full path where it arrived. Paths are full bot paths under the
  place's own folder: `/files/shared/…` for the home, `/files/bot/…` for a bot, `/files/chat/…` for a chat (400
  `files_path_outside` for any other, or for the folder itself as the source). A folder that isn't there yet is made;
  a name taken there gets " (2)", " (3)" before its extension. Refusals: 404 `files_file_gone` for a source that isn't
  there, or a personal table's record that isn't the caller's; 403 `apps_table_private` and `files_db_not_whole` for
  Database files they can't read, or can't read whole (above); 409 `files_transfer_same` for a move into the folder it's in, or a folder into itself or one of its folders;
  403 `bots_chat_join_first` ("Join this room to change its files.", `fileTransfer.js` `joinFirst`, D-74 amended
  2026-12-23) for a copy or move into a chat, or a move out of one, by someone who isn't one of its people (copying out
  of a room they can open is theirs); 409 `bots_chat_archived` into an archived chat, or a move out of one; 409 `files_storage_moving` while the home's
  files move (D-80); and 409 `files_wider_needs_confirm` ("Everyone who can open <place> will see this file.
  Continue?", `params.place`) when the source is a private chat (a private room, a chat with a bot or between two
  people) and the destination is the home's files, a bot's, a public room, or a private chat with someone not among
  the source's people, unless `confirmed` is `true`. The store's `transfer` (`fileCopies.js` `placeTransfer`) renames
  a move (copying then removing across disks, the source removed one entry at a time through each folder as opened
  without following links, so a link swapped in is removed itself, never what it leads to), and copies a folder one directory entry at a time, links left out,
  never reading the tree into memory. Every file that arrived is queued for a copy's check like a bot's saved file
  (`media.filesLater`, 200 at a time, each batch after the files are settled, D-90); the moved pages' versions and
  publications follow them, into another bot's folder too, all of the move's pages together once the files have moved
  (`pages.pathsChanged` with `toBotId`, D-74: the same statements for 2 pages or 40); a copied page gets a
  new key and no versions (`pages.copied`, all of a copy's pages together once they're copied: where the home keeps its
  files is asked, and the files sent on, as often for 2 pages as for 40).

- `GET …/files/content?path=[&download=1]` sends the file (read whole;
  the router doesn't pass streams through). Only
  pictures, sounds and plain text are shown inline, sandboxed (`Content-Security-Policy: sandbox`); everything else
  downloads, PDFs included, which the viewer shows as pictures of their pages (D-284).
- `POST …/files/upload` (multipart, field `file`, up to 150 MB, `UPLOAD_LIMIT`, through
  JSKIT's `runtime.uploads`) keeps a file the person attached in `Uploads` in the chat's folder, whoever else is in
  the chat, people alone included (D-114; with only a bot, the bot's; with neither, the home's), or the folder named by `?folder=` (a taken name gets a number) and answers `{path, name, size, type}`.
  A name a link holds (one a bot's command left) counts as taken, and the write opens only a free name, so an upload
  never writes through a link; a name taken meanwhile is refused with 409 `files_destination_taken`.
  A copy that checks pictures and videos (D-90) checks one before anything is written, read whole up to the limit:
  422 `media_blocked` ("This file can't be used.") or 503 `media_check_unavailable` ("This file can't be checked
  right now. Try again in a few minutes."), or the checker's own sentence; the chat's attachments and the file
  browser show it.
  `apps.textOf` reads a document's text in the sandbox for the bot's `read_file` tool.
- `GET …/files/storage` answers `{kind: "mercbot"}`, `{kind: "webdav", url,
  user, vendor}` or `{kind: "drive", accountId, account, folder, folderState, space,
  signedIn, gone, canSignIn}` for the home, each with `driveAccounts` (`[{id, label}]`, the home's
  connected Google Drive accounts) and `webdav`, whether this copy offers WebDAV storage (D-208). `canSignIn`: as in Connect accounts, the person added the account, or they
  may change the home's settings (D-111).
  `folderState` is `here`, `bin` or `missing` (null before Mercbot looked), and
  `space` `{used, limit, free, nearlyFull, at}` in bytes (`limit` and `free`
  null for a Drive without a limit), `nearlyFull` under 1 GB free
  (`NEARLY_FULL_BYTES`); with `?fresh=1` (Settings → File storage) Mercbot looks at the
  Drive now, at most 10 times a minute for a home on each server (`storageSettings.js` `mayLookFresh`,
  `FRESH_LOOKS_PER_MINUTE`: each look is a call to Google with the home's key, which any member may ask for), past which
  it tells what it last saw until the minute ends, as it always does otherwise (the Files page). Settings →
  File storage shows the space beside the folder and, through `storageNotices.js`, says
  when the folder is in the bin (what the bots save goes there with it; Google
  empties the bin after 30 days) or deleted, with Choose again for owners and
  admins (the same account saved again: a new folder, the files moved into it, or none for a deleted folder), and when
  the Drive is nearly full or full; the home's Files page tells everyone the same. Every answer has `move`, the home's
  latest move (`{status, cancelling, from, to, stage, files, bytes, filesDone, bytesDone, error, sourceUnreadable,
  startedAt, finishedAt}`, `from` and `to` as `{kind, label}`) or null; Settings → File storage follows a running one every
  2 s until the move ends or the section closes (the section loads in its shape, and a read that failed says "Where
  this home keeps its files didn't load." or the server's refusal, with Try again), with Cancel for owners and admins (Cancelling… until the move ends), and the Files page says the files are
  read-only meanwhile. Its button reads "Save and move the files" while another place than the current one is chosen
  (another kind, or another Drive account), else "Save" ("Checking…" while it's checked).
  `PUT …/files/storage` (owners and admins, else 403 `files_storage_manage_forbidden`, nothing changed) chooses one: `{kind:
  "drive", accountId}` makes or reuses Mercbot's folder (400
  `files_storage_drive_account_unknown` for an account the person doesn't
  reach, 409 `files_storage_sign_in_again` when it needs signing in again, 502 `files_storage_drive_unreachable` when
  Google doesn't answer or doesn't make the folder, "… Try again in a few minutes.");
  WebDAV storage is checked
  first (400 with the reason when it can't be reached or refuses the sign-in), and refused where this copy turned it
  off (403 `files_storage_webdav_off`, "This copy of Mercbot doesn't keep files in a home's own storage. Choose
  Mercbot's storage or Google Drive.", nothing reached or changed) or, where it keeps WebDAV on the public internet, at a
  private address (400 `files_storage_webdav_private`, "That address is on a private network, which this copy of Mercbot
  doesn't reach. Use your storage's address on the internet."); `withoutFiles: true` switches without
  the files. `DELETE …/files/storage/move` (owners and admins, else 403) cancels the running move (409
  `files_storage_move_none` when there's none).
- `GET …/files/preview?path=` answers `{kind: "pages", pages,
  more}`, `{kind: "image"}` (a picture, shown from `/content`), `{kind: "sound"}` (a sound, played from
  `/content`) or `{kind: "text", text, more}`, or 415 when there's no preview.

The file browser (D-47): one `FileBrowser` everywhere. On the left it lists every place the person can open, read
once as it opens (`GET …/files/places`, ordered by `filePlaces.js` `orderPlaces`): the chat it was opened from first
("This room", or "This chat" for a direct chat), then Home files, then the bots (the home's main bot first, when the
place says `main`), then the rooms and chats ("Rooms and chats", an archived one taking nothing new). On the right it
shows one folder of the place chosen, with breadcrumbs, upload and new folder (Enter pressed again while it's made
or renamed sends nothing more), reading each folder as it is opened
(`useFolderListing`), so a folder's older files and folders that hold only old files are reached however many newer
files the rest of the place has. Where it is narrower than 600px (a phone, or the details panel) the places are a
picker at the top instead. Each place is reached by the per-place routes as before: the home's naming neither chat nor
bot, a bot's naming the bot, a chat's naming the chat (through the bot whose card it's on, or the chat's first bot, for
the chat it was opened from, so the viewer offers Edit on computer there). The sidebar's Home files row, under BotApp Center
(D-158), opens `/w/<home>/files`, the browser at Home files; chat details' Files tab opens it at the chat; a
bot's card's Files tab at the bot's own files (`?bot=<id>&files=1` still opens that card on Files). The places and a
folder load as three rows in a row's shape; a read that fails says the server's refusal, else "The files couldn't
load." or "The places couldn't load."; an empty folder that takes files offers Upload files (never in Database files
or an archived chat).

Every file and folder has Open, Download (files), Rename, Copy to…, Move to… and Delete; in an archived chat, as in
Database files, only Open, Download and Copy to…, and a drag out copies. When a folder read asks for Google Drive to be
signed in again, the Sign in again offer follows only the latest read's answer. Copy to… and Move to… open
`MercbotPlacePicker` (a place, then a folder in it, then "Copy here" or "Move here"; it refuses an archived chat, a
folder into itself and a move to where it already is). Rows drag onto the places in the left column: a move, or a copy
with Ctrl held (⌥ on a Mac), the place saying "Move to <place>" or "Copy to <place>" while something is over it.
On the home's Files page (`HomeFiles.vue`, `FileBrowser` `addressed`), titled **Home files** as its sidebar row is (and
so are the phone's and the installed app's shortcuts, D-323), the place and folder open are in the address
(`?place=<key>&folder=<path>`, the folder left out at the place's root, replaced in place as they change), which a reload
or a shared link opens, an older chat than the newest listed too (read with the places, `?chat=`); a place the
person can't open opens Home files. New folder's dialog says "Make folder". The folder's
tools are worded buttons, New folder and Upload; uploads that went are said once, "Uploaded <name or N files> to
<folder in place>."; "Find in <folder>" narrows a folder read whole (no older files left out) on screen at once, with no
request; one the server listed only the newest 300 of is searched in the whole folder on the server once the person
pauses typing (`PLACE_SEARCH_PAUSE_MS`, the latest answer only), one request per search however big the folder, the
matches among the newest showing meanwhile. It says "Nothing in this folder matches “<words>”." only once the whole
folder was searched, the foot says how many older matches are left out, and a folder's own foot adds "Find searches
them all.".
`useFileTransfer` runs all of them alike: a move inside one place is the place's own `POST …/files/move`; anything else
is `POST …/files/transfer`, and its 409 `files_wider_needs_confirm` asks "Let more people see it?", "Everyone who can
open <place> will see this file.", sending it again with `confirmed: true` on its yes, which says what it does: Copy or
Move (`confirmLabel`; Continue for a file added to a chat). In the browser, one that went says what went
where in the shared snackbar ("Copied budget.xlsx to Invoices in Ledger's files.", "Moved notes.txt to Home files."),
with Open, which opens that folder. Refusals go to the shared snackbar, in the server's words, never the transport's
(`accountApi.js` `saidByServer`). The message box's + has Add from files…: the same picker over every other place, choosing files (in a folder
the server listed only the newest 300 files of, it says how many older ones aren't shown, and its Find searches the whole
folder on the server once the person pauses typing, so an older file can be added too), each
copied into the chat's `Uploads` by the same transfer and attached to the message being written as an attached upload
is (`useComposerFiles` `addCopies`: its name, size and path in the chat's folder); a file not copied is left out. A file
chosen with Attach files shows above the message box at once and goes up through `sendToFolder` (XMLHttpRequest, so its
card says how much has gone, "Uploading 37%", with a bar at its foot); the same file chosen again while attached goes up
once, its cross stops the upload, and Send waits until every file is up (`useComposerFiles` `addFileList`, `remove`).
Files dragged from the computer over an open chat show its drop zone over the whole chat, "Drop to add to this chat"
(`fileDrop.js` `useFileDrop`, counting the drag's enters and leaves so its children never make it flicker, gone when the
drag leaves, ends, is dropped elsewhere or Esc is pressed); dropped, they're attached by the same `addFileList`, the one
function Attach files, the camera and sharing in use. An archived chat, or a direct chat with an archived bot, shows the
zone saying "You can't add files to this chat" and attaches nothing. A file dropped where no drop zone takes it never
opens in the page in Mercbot's place (`keepPageOnFileDrops`, installed in `src/main.js`, only for file drags no zone
took) (D-114, 2026-12-07). A card in the message box is a button, "Preview <name>": an image's shows a thumbnail made
from the file on the device as it's chosen (`useComposerFiles` `thumb`, an object URL let go once its card goes), and
once the file is up it opens in `MercbotFileViewer` from the chat's folder; its cross is a button of its own. A file
sent with a message (a picture or any other) opens the same viewer (`MercbotTimeline` `preview`), and a file the viewer
has no preview for says its kind and size beside Download.

The bots package gives each reply the tools `list_files`, `app_help`, `use_app`,
`move_file` (inside one folder) and `transfer_file` (to another place, on a card; `genesis/program/bots/bot-tools.md`). Every file under `/files/` that an app call names and that was
saved during the reply becomes a `files` message (`{files: [{path, name, size}]}`)
after the reply's text. The timeline shows it as file cards, and the viewer shows them: `GET …/files/preview` answers an
.xlsx or .csv as `{kind: "sheet", sheets: [{name, rows, more}], more}` (`sheetPreview.js`: every sheet by name, at
most 10 sheets, 500 rows and 40 columns each, cells as text, an .xlsx number or date as its cell's number format says
(the cell's `s` style, its `cellXfs` entry in `xl/styles.xml`, and that entry's format: the file's own `numFmts` code,
or one of Excel's built-in ones by id; the styles read once a file, the cells only to the last row shown), formatted by
`numfmt` (MIT, added 20 Dec 2026), so a money cell formatted `0.00` shows 84.60, `#,##0` 1,234, `$#,##0.00` $84.60,
`0%` 13%, `d/m/yyyy` 20/11/2026 and built-in id 14 11/20/2026 (a date goes back to the serial number the file keeps,
read-excel-file's Date plus 25,569 days, so no time zone moves it and numfmt counts Excel's 29 Feb 1900); a date
without a date format of its own (a General or text format, or a cell of type `d`) as `2026-11-23` with its time when
it has one, and a number in General, or with a format code `numfmt` can't read, as an app's `showValue` shows one (a fraction to 10 significant figures, so a saved sum's
floating-point noise, 84.6000000000001, shows as 84.6; a whole number whole), empty rows at the end and empty columns on
the right left out; one it can't read falls back on pictures), which
the viewer draws as a table with column letters and row numbers that stay in view, numbers to the right, and a tab per
sheet; a Markdown file formatted, tables and task boxes included, with Formatted and Source to read it as written;
other text as it is; and documents, other spreadsheets, slides and PDFs as page pictures. Given another file while
open, the viewer shows that one, a late preview of the one before never showing; it takes the keyboard's focus as it
opens, keeps Tab inside it and gives focus back as it closes (`useViewerFocus.js`); Escape closes it first, unless
it ends a word still being composed (`useEscapeToClose.js`), and Edit on computer refused says the server's words,
else "The computer couldn't open it.", its button becoming Try again when the computer or its app failed or nothing
answered. Inside a phone app, where a picture or a link sends no cookie, a file's preview, picture and
Download take a signed link to their path (`serverAddress.js`, which the application shell explains): Download, in the
viewer, the file browser's menu and an old page's Share, is offered only once its link has arrived, never as an empty
address that would download the page.

## Proved by

- `tests/server/listenSocket.test.js`, `tests/server/listenSocket.integration.test.js` (D-268; the gateway: `tests/server/gateway.test.js`, `tests/server/toolbox/webdavStorage.toolbox.js`; a Drive with its keys handed to rclone: `tests/server/rcloneStart.test.js`, `tests/server/toolbox/driveMount.toolbox.js`)
- `tests/server/files.test.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/filesQueryCounts.integration.test.js`
- `tests/server/toolbox/officeApps.toolbox.js`
- `tests/server/databaseFiles.test.js`
- `tests/server/sheetPreview.test.js`
- `tests/server/filesBucket.test.js`
- `tests/server/mediaChecks.integration.test.js`
- `tests/server/mediaCheckRoutes.integration.test.js`
- `tests/server/toolbox/driveMount.toolbox.js`
- `tests/server/driveStorage.integration.test.js`
- `tests/server/ownStorageCopies.test.js` (D-317: the working copies removed on stop, on start and by the sweep; `kept` in `tests/server/driveStorage.integration.test.js`, a Drive signed out for 23 h 59 min kept and for 24 h not, on a clock the test moves, the sweep on every server's listen in `tests/server/filesFeatureLifecycle.integration.test.js`)
- `tests/server/toolbox/fileMoves.toolbox.js`
- `tests/server/fileTransfer.integration.test.js`
- `tests/client/storageNotices.vitest.js`
- `tests/client/uploadRefusal.vitest.js`
- `tests/client/composerUploads.vitest.js`
- `tests/client/fileBrowser.vitest.js`
- `tests/client/downloadLinksPending.vitest.js`
- `tests/server/accountFiles.test.js`
- `tests/e2e/files.spec.ts`
- `tests/e2e/drive-storage.spec.ts`
- `tests/server/filesRoutes.integration.test.js`
- `tests/server/chatUploads.integration.test.js`
- `tests/server/filesKeys.integration.test.js`
- `tests/server/profilePictures.integration.test.js`
- `tests/server/profilePictures.test.js`
- `tests/server/filesFindAndTicks.test.js`
- `tests/client/fileBrowserFind.vitest.js`
