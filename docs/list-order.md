# Lists that promise an order

JSKIT's read-every-row helpers (`queryAll`, with or without `take`, and `queryPages`) read in id order unless the call
names a `sort`, by design: they ignore a resource's `defaultSort`, which only the paged `query` applies. A sort without
the id gets it appended, ascending, so a named sort is stable. Most of Mercbot's tables have integer ids from a
sequence, so their id order is the order rows were made. Six have text ids: `apps`, `app_tables`, `app_fields`,
`app_scripts` and `app_practices` (`newId`, random) and `mercbot_servers` (a server's own name), so their id order is
no order anyone can rely on.

Read on 29 Nov 2026 (main cfadadb): where each read's rows go, and whether something there promises an order.

## What was found

147 `queryAll`/`queryPages` calls in `packages/` (none in `server/`), 63 of them naming a sort (one of those reads one
row at most, and counts as unique below). Every sorted one sorts by what its readers are promised (its doc comment, the
screen or the bot's tool). No unsorted one hands its rows to a promised order, so no call changed:

| Reason | Calls |
| --- | --- |
| sorted (names the sort it promises) | 62 |
| unique (one row at most) | 28 |
| lookup (read into a map, or found by key) | 21 |
| set (membership, or ids handed on) | 20 |
| independent (each row handled on its own) | 7 |
| exists | 3 |
| unpromised (shown or answered in no stated order) | 3 |
| minmax, resorted (put in another order before use), sweep | 1 each |

39 of the sorted calls sort by the id alone (newest or oldest first, a chat's messages, people in the order they
joined, the home's bots, routines and accounts in id order), all on tables with integer ids from a sequence, where it
is the order the rows were made.

## Changed calls

None, so no test was added: a test that pins an order nothing promises would make one up.

## Unpromised lists

Three reads answer rows in id order where nothing states an order, and two of them read a table with random text ids,
so the order is arbitrary, though the same at each read:

- `apps/apps.js:74` `liveAndDraftVersions`: the apps, by id. It feeds `tablesUsed` (a table's **Used by** on the Data
  tab, and an app's "Shares its data with …" in its details, `appDataPlace.js`), `fieldUses` (a field's removal card,
  app by app) and `views.js` `usesOf` (the apps named in "… shows this view"). Name order would read better there; it
  is not promised anywhere.
- `computer/computerRecords.js:160` `liveServers` and `:175` `servers`: the servers by their names, for a placement
  that chooses itself and for whoever runs the copy (D-88).

One sorted read has ties its sort can't break in a useful way: `apps/tables.js:24` `loadTables` sorts the home's tables
by `createdAt`, which is the database's transaction time, so tables made in one transaction share it and their random
id breaks the tie. Nothing states the tables' order.

## Each call

From `packages/`, each call's line, function and reason.

- `account/src/server/accountService.js`: 74 vault (sorted, newest first), 148 savedLogins (sorted), 155 savedLogin
  (unique).
- `account/src/server/push.js`: 142 mine (sorted), 198 addDevice (unique), 208 addDevice (sorted, the oldest past the
  limit), 238 settingsOf (lookup), 251 send (independent).
- `apps/src/server/appRemoval.js`: 54 removed (sorted, the last removed first), 83 bringBack (set).
- `apps/src/server/appSending.js`: 67 today (lookup).
- `apps/src/server/apps.js`: 74 liveAndDraftVersions (unpromised), 76 liveAndDraftVersions (lookup), 108 setPins (set),
  113 setPins (sorted), 114 setPins (set), 130 templateAppsOf (sorted, oldest first), 198 list (sorted, by name), 199
  list (sorted), 298 viewsOf (set), 301 viewsOf (lookup), 319 namedViews (lookup), 338 saveDraft (set).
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
  (unpromised), 175 servers (unpromised).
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
