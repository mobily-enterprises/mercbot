# Lists that promise an order

Every list read that a caller treats as ordered (a page, a log, a history, a picker, a round) states its order in the
query, with the id as the tie-break.

JSKIT's read-every-row helpers (`queryAll`, with or without `take`, and `queryPages`) read in id order unless the call
names a `sort`, by design: they ignore a resource's `defaultSort`, which only the paged `query` applies. A sort without
the id gets it appended, ascending, so a named sort is stable. The paged `query`, and AnyAPI's reads of an app's data,
go through json-rest-api's stable sort, which does the same: no sort reads in id order, and every sort ends with the
id. Mercbot names no `defaultSort`. Most of its tables have integer ids from a sequence, so their id order is the order
rows were made. Six have text ids: `apps`, `app_tables`, `app_fields`, `app_scripts` and `app_practices` (`newId`,
random) and `mercbot_servers` (a server's own name), so their id order is no order anyone can follow.

Read twice on 29 Nov 2026. The first pass (main cfadadb) read the 147 `queryAll`/`queryPages` calls and changed
nothing. The second (main ff6f7ae) read every other way a list is made: the paged `query` calls, the raw knex reads,
the aggregates, and the lists that come from no database (folder listings, sorts in memory, maps), and the reads the
first pass left unpromised. It found two lists in no order anyone could follow and fixed them, each with a test seen to
fail first.

## Changed

| List | Where it is shown | Sort | Test |
| --- | --- | --- | --- |
| `apps/apps.js` `liveAndDraftVersions`: the apps, for `tablesUsed`, `fieldUses` and `views.js` `usesOf` | a table's **Used by**, an app's "Shares its data with …", a field's removal card, "… shows this view" | `name, id` (the apps list's order; it was the random id) | `tests/server/appsUsedByOrder.integration.test.js` |
| `files/fileStore.js` `byNewest`, for `list` and `listFolder` | the file browser's folder, and the bots' listing, each cut at 300 | `-modified, path` (files changed at one moment came as the disk handed the folder over) | `tests/server/files.test.js`, "files changed at the same moment are listed by path…" |

## What was found

### `queryAll` and `queryPages` (147 calls)

64 name a sort (one of those reads one row at most, and counts as unique below). Every sorted one sorts by what its
readers are promised (its doc comment, the screen or the bot's tool):

| Reason | Calls |
| --- | --- |
| sorted (names the sort it promises) | 63 |
| unique (one row at most) | 28 |
| lookup (read into a map, or found by key) | 21 |
| set (membership, or ids handed on) | 20 |
| independent (each row handled on its own) | 7 |
| exists | 3 |
| id (in id order, where that order is the promise or no order is asked) | 2 |
| minmax, resorted (put in another order before use), sweep | 1 each |

39 of the sorted calls sort by the id alone (newest or oldest first, a chat's messages, people in the order they
joined, the home's bots, routines and accounts in id order), all on tables with integer ids from a sequence, where it
is the order the rows were made. `apps/apps.js:74` `liveAndDraftVersions` was the first pass's third unpromised read;
it is now sorted (above).

`computer/computerRecords.js:160` `liveServers` and `:175` `servers` read the servers in id order, which is their
names': a placement that chooses itself, and a list for whoever runs the copy (D-88). Both are left as they are (id).

One sorted read has ties: `apps/tables.js:24` `loadTables` sorts the home's tables by `createdAt`, the database's
transaction time, so tables made in one transaction (a template's) share it, and then come in their random id's order,
appended by JSKIT. That order is the same on every read, and nothing states the tables' order beyond oldest first, so
the call is left as it is (sorted). Its fields, `:25`, sort by position.

### The paged `query` (76 calls)

31 name a sort. Of the 45 that don't:

| Reason | Calls |
| --- | --- |
| unique, exists (`page: { size: 1 }` on a key, or whether any row matches) | 32 |
| sorted (the sort is in the query object built above the call: `turnRepository.js:51`, `integrationsService.js:367`, `reports.js:167`'s `params`) | 3 |
| lookup (an app's rows by their ids, a batch at a time: `anyapi.js:191`, `dataGate.js:155`, `:562`, `rollups.js:82`) | 4 |
| sum (`dataGate.js:509`, a calculated field's total, paged in id order) | 1 |
| independent (`recordChecks.js:113`, each taken value refused on its own) | 1 |
| an app's own screen query (`runtime.query` in `builderTools.js:90`, `views.js:98`, `trial.js:100`, `registerRoutes.js:173`): the Builder's sort, else id order | 4 |

### Raw knex reads (29, each marked `// Knex:`)

Every one that hands rows to a list orders by what it promises and ends with an id: the bots a person made and their
chats (`makerRepository.js`, `createdAt`/`lastActivityAt` then id), the hidden and archived chats and the public rooms
(`sharedChatRepository.js`, `publicRoomRepository.js`, id), a chat's newest line, its lines past its digest and the
bot's chats with new lines (`messageRepository.js:105`, `roomsMemoryRepository.js:310`, `:368`, `:416`), the searches
(`messageRepository.js:258`, `:269`, `knowledgeRepository.js:220`, `roomsMemoryRepository.js:487`: rank or match
position, then id), the newest things made (`messageRepository.js:298`, a window by id), the routines searched (`:346`,
id), the watches and jobs with changes (`appsRepository.js:14`, `:28`, id), each script's latest runs (`:54`, id) and
the apps a person made (`:116`, `createdAt` then id). The rest are counts and totals (`messageRepository.js:234`,
`roomsMemoryRepository.js:329`, `:342`, `:450`, `:453`, `appsRepository.js:130`, `:144`), a lookup by home
(`fileStorageRepository.js:17`), a prune and an index step (`appsRepository.js:86`, `:103`), and one bounded measure:
`roomsMemoryRepository.js:392` `newWords` sums the lengths of at most `rows` new lines in no order, and its caller only
asks whether they pass the digest's threshold, which a capped read always does (count).

### Aggregates (25 `aggregate` calls)

Reports, spending and usage group by their keys, and json-rest-api breaks ties by the grouped fields, so pages never
overlap; a total is one row. None needs a sort of its own.

### Lists that don't come from the database

- **Folder listings.** `fileStore.js` `list` and `listFolder` were the one promised order with ties (changed, above).
  `folderTree` (Move to…) sorts its folders by path. The walks behind `list` and `folderTree` stop at 5,000 entries in
  the order the disk hands them over, and say so (`partial`): which 5,000 is left to the disk (cut). The templates, the
  shared tables' catalogue, the skills, the integrations' catalogue and a template's result files are read from folders
  and sorted by name, key or rank then name. The other listings sweep (old command outputs, computers' folders, stale
  sandboxes, profile pictures, retention's months) or copy (`fileCopies.js`, `syncedTree.js`), so their order changes
  nothing.
- **Sorts in memory.** `botTurns.js` `recentFiles` sorts the chat's, the bot's and the home's listings newest first and
  keeps 12: a stable sort of three listings that are each in a fixed order, so ties keep chat, bot, shared, then path
  (resorted). `chatMembers.js`'s list (everyone first), `appsRuntime.js` `homePeople` (by name, over people read in id
  order) and `integrationsService.js` `comingSoonWanted` (people, then name) are stable sorts over rows already in a
  fixed order.
- **Maps.** A map keeps the order rows went in, so one built from a sorted read keeps that order (`tablesUsed`'s map of
  apps follows `liveAndDraftVersions`); the others are lookups.
- **Git output.** No server code lists what `git` prints; a coding run's bot reads it on its own command line.
- **Outside services.** Microsoft Graph's mail, drafts and folder children (`bots/src/server/microsoftApps.js`) come in
  that service's own order, which is outside this note.

## Each call

From `packages/`, each call's line, function and reason.

- `account/src/server/accountService.js`: 74 vault (sorted, newest first), 148 savedLogins (sorted), 155 savedLogin
  (unique).
- `account/src/server/push.js`: 142 mine (sorted), 198 addDevice (unique), 208 addDevice (sorted, the oldest past the
  limit), 238 settingsOf (lookup), 251 send (independent).
- `apps/src/server/appRemoval.js`: 54 removed (sorted, the last removed first), 83 bringBack (set).
- `apps/src/server/appSending.js`: 67 today (lookup).
- `apps/src/server/apps.js`: 74 liveAndDraftVersions (sorted, by name), 76 liveAndDraftVersions (lookup), 108 setPins
  (set), 113 setPins (sorted), 114 setPins (set), 130 templateAppsOf (sorted, oldest first), 198 list (sorted, by name),
  199 list (sorted), 298 viewsOf (set), 301 viewsOf (lookup), 319 namedViews (lookup), 338 saveDraft (set).
- `apps/src/server/practice.js`: 146 sweep (set).
- `apps/src/server/registry.js`: 309 lockedTable (sorted, by position).
- `apps/src/server/scriptAi.js`: 173 listFor (sorted, newest 20).
- `apps/src/server/scriptDrafts.js`: 103 liveScripts (sorted), 125 rules (sorted), 128 rules (sorted).
- `apps/src/server/scripts.js`: 93 startAgain (independent), 182 scriptOf (unique), 255 setEnabled (unique), 292 list
  (sorted), 334 overview (sorted), 336 overview (sorted, its apps' name order), 507 runNamed (unique), 592
  functionRows (sorted).
- `apps/src/server/tables.js`: 24 loadTables (sorted), 25 loadTables (sorted, by position).
- `apps/src/server/templateFollow.js`: 73 follow (independent).
- `apps/src/server/views.js`: 75 list (sorted, by name), 77 list (lookup), 195 retired (sorted), 212 bringBack (set).
- `apps/src/server/watches.js`: 171 list (sorted), 186 idsOfHome (sorted).
- `apps/src/server/webAccess.js`: 46 rowsOf (sorted), 109 fetch (unique).
- `bots/src/server/records/agentTables.js`: 61 working (lookup), 65 working (set).
- `bots/src/server/records/archiveRepository.js`: 42 seatsOf (sorted).
- `bots/src/server/records/botRepository.js`: 37 list (sorted), 44 byIds (sorted).
- `bots/src/server/records/builderSeats.js`: 19 changeAppBuilder (set), 21 changeAppBuilder (minmax).
- `bots/src/server/records/chatRepository.js`: 47 byIds (sorted), 216 peopleOf (sorted, in the order they joined),
  240 botsOf (sorted, by seat), 243 botsOf (lookup), 284 ofPerson (sorted, as its page), 330 seatBots (lookup), 606
  readableFrom (set), 630 personLeft (set), 635 personLeft (set), 647 emptiedPrivateChats (set), 650
  emptiedPrivateChats (set), 665 syncMembers (set).
- `bots/src/server/records/commonKnowledgeRepository.js`: 59 addFromCard (unique), 69 addFromCard (unique), 101 find
  (unique).
- `bots/src/server/records/directory.js`: 47 listHomeBots (sorted), 56 homeBotFaces (sorted), 77 openableChats (sorted,
  newest made first), 160 liveChatBotIds (set), 166 botsInChat (sorted), 184 seats (sorted), 197 seatsOfBot (sorted).
- `bots/src/server/records/followUpRepository.js`: 133 startable (unique).
- `bots/src/server/records/githubRepoRepository.js`: 66 allows (exists), 81 allow (exists), 103 listFor (sorted, newest
  first).
- `bots/src/server/records/homeTemplateRepository.js`: 33 withSummaries (lookup), 40 list (sorted, by tag), 45 tagsOf
  (set).
- `bots/src/server/records/knowledgeRepository.js`: 55 list (sorted, oldest first), 68 piece (unique), 80 texts
  (resorted, in the order given).
- `bots/src/server/records/messageRepository.js`: 93 catchUp (sorted), 121 latestPerConversation (lookup), 126
  messageIn (unique), 182 messagesAfter (sorted), 224 pinnedBefore (sorted), 434 seen (sorted).
- `bots/src/server/records/newBotRepository.js`: 61 followedOf (lookup), 78 onTemplate (sorted, then working ones
  first).
- `bots/src/server/records/policyRepository.js`: 18 policy (unique), 19 policy (sorted).
- `bots/src/server/records/publicRoomRepository.js`: 45 publicRooms (sorted, as its page).
- `bots/src/server/records/pushQueueRepository.js`: 82 notePosted (independent), 134 stillUnread (lookup), 135
  stillUnread (lookup), 136 stillUnread (lookup).
- `bots/src/server/records/roomsMemoryRepository.js`: 81 digestOf (unique), 89 digestsOf (lookup), 248 botsOfChats
  (set), 259 chatsOf (lookup), 265 chatsOf (sorted, newest activity first).
- `bots/src/server/records/sectionRepository.js`: 18 sectionsOf (sorted, by position).
- `bots/src/server/records/sharedChatRepository.js`: 53 tuckedAwayWith (sorted, as its page), 54 tuckedAwayWith
  (lookup).
- `bots/src/server/records/turnRepository.js`: 52 messages (sorted).
- `bots/src/server/records/workRepository.js`: 123 request (unique), 260 claimStalledRoutine (unique), 312 routinesOf
  (sorted), 322 routinesIn (sorted), 333 routinesOfHome (sorted), 342 routineIdsOfHome (sorted), 352 routine
  (unique), 375 routineOf (unique).
- `computer/src/server/computerRecords.js`: 90 awakeInHome (set), 147 liveServer (unique), 160 liveServers
  (id), 175 servers (id).
- `files/src/server/fileMoves.js`: 329 putAway (unique), 379 sweep (sweep).
- `files/src/server/internetUsage.js`: 113 readDay (unique).
- `files/src/server/pages.js`: 311 restore (unique), 356 pathsChanged (independent).
- `files/src/server/shellRuns.js`: 109 stopStale (independent), 118 runningBefore (exists), 143 commandOutput (unique).
- `files/src/server/storageSettings.js`: 41 row (unique).
- `integrations/src/server/accounts.js`: 102 reachable (sorted), 179 addedBy (sorted).
- `integrations/src/server/appPeople.js`: 53 linksOf (sorted).
- `integrations/src/server/connector.js`: 229 storedRow (unique), 464 storedTools (lookup).
- `integrations/src/server/integrationsService.js`: 139 list (lookup), 142 list (sorted), 143 list (set), 244
  uninstall (unique), 354 skills (sorted), 368 skillNames (sorted), 374 actionsOff (lookup).
- `websites/src/server/websites.js`: 145 websiteOf (unique), 158 publicationOf (unique), 336 pageChanged
  (independent).
