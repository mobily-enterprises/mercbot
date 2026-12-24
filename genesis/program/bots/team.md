# The home's bots and their cards

Bots are members of the home, as people are (D-112): everyone in the home sees every bot and can bring it into a
room. This boundary owns the sidebar's People and Bots as the home lists them, a member's card, renaming, archiving
and deleting a bot, the main bot, and a bot's Library of what it made in the chats the person can open. Making bots is the bot templates module
(`genesis/program/bots/templates.md`).

## Sources

- Main: `packages/bots/src/server/botList.js`
- `packages/bots/src/server/botSettings.js`
- `packages/bots/src/server/botArchive.js`
- `packages/bots/src/server/botLibrary.js`
- `packages/bots/src/server/workPause.js`
- `packages/bots/src/server/botRows.js`
- `packages/bots/src/server/botsError.js`
- `packages/bots/src/server/botsService.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/records/botRepository.js`
- `packages/bots/src/server/records/archiveRepository.js`
- `packages/bots/src/server/records/makerRepository.js`
- `packages/bots/src/server/records/messageRepository.js`
- `migrations/20261122120000_chats_core.cjs`
- `migrations/20261121220000_archived_bots.cjs`
- `src/components/mercbot/MercbotMemberCard.vue`
- `src/components/mercbot/MercbotDetailsPanel.vue`
- `src/components/mercbot/useTeam.js`
- `src/components/mercbot/useBotLibrary.js`
- `src/components/mercbot/archiveBot.js`
- `src/components/mercbot/MercbotBotArchive.vue`
- `src/components/mercbot/MercbotBotTone.vue`
- `src/components/mercbot/MercbotGithubReposSection.vue`
- `src/components/mercbot/MercbotArchivedBotBanner.vue`
- `src/components/mercbot/botsApi.js`
- `packages/bots/src/server/botAdditions.js`
- `packages/bots/src/server/botPalette.js`

## Public contract

**A bot** is a `bots` row of its home: name, shape, palette colour, whether it's the main bot (`is_main`, one per home),
who made it (`made_by`, kept null once that account goes, so a person's account going deletes nothing they made), its
template and additions (D-98) and since when it's archived (`archived_at`, `archived_by`, D-108). It has no mode and
no person of its own: what it sees is decided by the chat it's in (`genesis/program/bots/chats.md`). Every route is
under `/api/w/:workspaceSlug`, for a member of the home; a bot of another home answers 404.

**Reading the home's bots** (`botList.js`): `GET …/bots` lists the home's bots, archived ones too, each as the sidebar's
Bots and a bot's card show it
(`toBot`: its look, `isMain`, `madeBy`, its template's chip, whether it has additions and their first line,
whether it is a starter app's own bot (`starter`: Planner, Calendar's, D-277, by its `library_template`; setup on the
page counts a home whose only other bots are these as new, as the server's own onboarding check does),
when it was made (`createdAt`, which keeps a new bot out of the sidebar's "N more") and `archivedAt`), with who made
it (`madeByName`, "you" for the person), who archived it, whether it builds the home's apps (`isBuilder`) and whether the person may archive and unarchive it (`canArchive`), and its tone: four reads (the Builder, the bots, the
home's tone, the names) whatever the number of bots. `GET …/bots/:botId` answers one bot the same way (`{ bot }`). Everyone in the home hears a `bot` event
(`{ botId, change }`) when bots change, on any server.

**Changing a bot** (`botSettings.js`): `PATCH …/bots/:botId {name?, additions?, main?}`: its name and its additions are
for its maker and the home's owners and admins (403 `bots_rename_forbidden` "Only the person who made <Bot> and the
home's owners and admins can rename it.", 403 `bots_additions_forbidden`); `main: true` makes
it the home's main bot, only for owners and admins (403 `bots_main_bot_manage_forbidden` "Only the home's owners and
admins can replace the main bot."). An archived bot is refused (409 `bots_bot_archived` "<Bot> is archived. Resume
it to continue."). `DELETE …/bots/:botId` deletes it for everyone in the home, by its maker and the home's owners and
admins (403 `bots_delete_forbidden`), never the main bot (409 `bots_main_bot_delete` "<Bot> is this home's main bot,
so it can't be deleted. Make another bot the main bot in Settings first."). Its seats in every chat go with it, and so does each person's direct chat with it (those chats' computers
and folders are removed; where it led another chat, the next bot leads, with its routines there, D-197); what it wrote elsewhere stays, its author gone. Everyone
in the home hears it, and each person who had a direct chat with it that the chat is gone. The page offers neither
Delete nor Make main bot today.

**Archiving a bot** (D-108, `botArchive.js`): `POST …/bots/:botId/archive` and `…/unarchive`, for its maker and the
home's owners and admins (403 `bots_archive_forbidden`, decided before anything about the bot is said). The main bot
(409 `bots_archive_main` "<Bot> is this home's main bot, so it can't be archived. Make another bot the main bot in
Settings first.") and the Builder (409 `bots_archive_builder` "… Make another bot the Builder in Settings first.")
aren't archived.
Archiving pauses its routines and watches in every chat it's in, the Private ones the person can't open too, with a
"Paused while archived" line there, each watch keeping that its bot was archived as why it's paused (where it led a chat, the next bot leads first, taking its routines there, D-197); archiving one already archived changes nothing.
An archived bot never speaks, takes no requests, isn't added to chats and isn't offered in pickers; its direct chat
shows "<Bot> has left <home>" with who archived it and Resume for whoever may (`MercbotArchivedBotBanner.vue`). Resume,
there or on its card, is sent once however often either is pressed, both reading "Resuming…" until the answer
(`botsApi.js` `resumingBots`).
Unarchiving brings it back in every chat it was in, as it was; its paused routines and watches wait for someone to
resume them. Each answers the bot as the home lists it; everyone in the home hears it.

**Library** (`botLibrary.js`): `GET …/bots/:botId/library` lists what the bot made (files, charts, pictures, pages and
views, one entry per path) in every chat the person can open, and nothing from the others: the newest 400, then every
older pinned one, so a pin never drops out (two reads), with `older: true` when it left older things out (its page of 400
says whether more are older; 2026-12-11), so the card never shows the newest as all the bot made; each entry's
`inChat` says whether the person is one of the people of the chat it was made in (one read more, for every chat at
once). `POST …/library/pin {messageId, path, pinned}` pins or unpins
one, by one of its chat's people (404 `bots_library_entry_not_found` for a chat they can't open; 403
`bots_chat_join_first` for someone who reads a public room without joining it, as writing there is, D-74 amended
2026-12-23); a card's own pin is merged in by the database, so a delete that marked it meanwhile isn't undone. `DELETE
…/library/pages/:messageId` deletes a page, after the person confirmed, by one of the people of the chat it was made in
(the same 404 and 403): its file goes with its versions and link
(D-74), and every card of it is marked deleted wherever the same file shows (the home's shared folder is everyone's,
the bot's folder the bot's in all its chats, a chat's folder that chat's). It's the person's own action, so it
reaches the bot's and the home's folders even from a Private chat (D13). It answers the Library and the cards in the
page's chat.

**For other features:** `mercbot.bots.records`' `makers.botsMadeBy(userId, limit, options)` answers the bots a person
made, newest first, with their homes, `makers.botsInHomes(workspaceIds, limit, options)` the bots of a few homes,
whoever made them, newest first, with whether each is archived, and `makers.chatsOf(userId, workspaceIds, limit, options)` the chats a person is
in, latest activity first (only which chat, its kind, where and when, never a title or a message), in every home the
options reach (a system context's every home; a request's its own).

**People and Bots** (`useTeam.js`, the sidebar's sections, `genesis/program/application/shell-navigation.md`; D-117).
There is no Team page: the home's people and bots are listed in the sidebar. People: the home's other people, each
opening the person's private chat with them; its + is a copy's own invitation (`extensions.js` `peopleActions`),
and without one People shows only while the home has someone else. Bots: the active bots, the main bot first, each
opening the person's direct chat with it, whose details are its card; its + opens Add bots; under "Archived bots"
each archived bot opens its card, where whoever may resumes it. The home's people come from JSKIT's members list, a
page of 100 at a time; its bots from `GET …/bots`.

**A member's card** (`MercbotMemberCard.vue`, opened from a chat's people and bots, from Archived bots, the palette
and a link beside the chat shown (`&member=bot:<id>` or `person:<id>`), and as a direct chat's details): a person's
name, role, Message (which opens the person's private chat with them, not shown in that chat itself) and "Chats you
share" ("No chats with <name> yet."): the person's chats the member is in, leaving out the ones they've hidden or that
are archived until they press "Show hidden and archived", which reads those the member is in from the server, 20 at a
time (`chatsApi.sharedTuckedAway`, `GET …/chats/shared`, `genesis/program/bots/chats.md`), below the others, with "Show
more" while there are more; the person's own card ("(you)") has instead "Your account": how everyone in the home sees
them, and "Change your name, picture and settings", which opens Settings → General. Opened beside a chat, a card has an
arrow back to Chat details in place of Close. A bot's name (editable by whoever may), template tag and Message, with tabs "Details"
(Instructions, Tone, Knowledge, Rooms memory with its link to the home's common knowledge, the GitHub repositories the
person let it use in its commands when there are some, each "Always" or "For one task, until <time>" with a remove
button that asks first ("Remove <owner/name>?", "<Bot> will ask you again before its commands use it.",
`MercbotGithubReposSection.vue`, D-128, `genesis/program/bots/bot-tools.md`), Recurring tasks when it has some (its
routines, each naming its chat, and its watches, each the shared row of Settings → Recurring tasks, with "All of <Bot>'s
recurring tasks, with what they cost →", `genesis/program/bots/routines.md`, D-323), where it leads the open chat
"Uses this chat's computer" with Open, which opens that chat's computer beside the chat (D-197), a "Main bot" or "Builder" chip with a link to Settings for the home's
owners and admins, `MercbotBotMain.vue`, D-119, and Archive, `MercbotBotArchive.vue`; Instructions show their shape
while they're read and a failed read in place with Try again), each terse: an empty one is
one short line or not shown. Tone (`MercbotBotTone.vue`) is a select named "<Bot>'s tone": "Same as the home
(<the home's level>)" then the five levels, with what the chosen one means; the home's owners change it (the bot's
update with `tone: "home" | level`, `botSettings.js`: 403 `bots_tone_forbidden`, "Only the home's owners can change
<Bot>'s tone.", for its maker and the home's admins too, 400 `bots_tone_invalid` for any other value; `bots.tone`, null
for the home's, D-276; Team's list gives each bot `tone`, null when it follows the home's, and `toneEffective`, the
level its chats follow, `botList.js`), once at a time with "Saving…", a refusal's words under
it and the choice before kept, and the bot as kept goes to the team's list (`changed`); everyone else, and anyone on an
archived bot, reads it with "Only the home's owners change it.", under "Chats inside apps stay calm: never more
playful than Neutral." Then "Files" ("This chat" when opened from a chat and "<Bot>'s files", then "Home files →" to
the Home files page; Move to… still offers Home files, D-119), "Library" (Pinned, then each day, each
item with Pin, and Open, Share… and Delete for a page, Pin and Delete only on an entry whose chat the person is in
(`inChat`), so one from a public room they read without joining offers a page's Open and Share… alone, and a file
there no "…" at all; empty: "Anything <Bot> makes in the chats you can open, like
pages, views and files, will be kept here."; a first read that failed says so in place with Try again, never as an
empty Library, and a later one keeps the rows shown). A card has no Computer tab (D-323): a chat's computer is shown in
that chat's details. Archive says in one line what it does ("Removes
<Bot> for everyone. Its chats stay."), asks first in the same words ("Removes it for everyone. Its chats stay.", `archiveBot.js`), and where the bot can't be archived says only
why ("The main bot can't be archived. Make another bot main first.").

## Proved by

- `tests/server/archiveBots.integration.test.js`
- `tests/server/homeTones.integration.test.js`
- `tests/server/botLibrary.integration.test.js`
- `tests/server/botAdditions.test.js`
- `tests/client/teamPage.vitest.js`
- `tests/client/chatDirectory.vitest.js`
- `tests/client/teamReads.vitest.js`
- `tests/client/archiveBots.vitest.js`
- `tests/client/mainBotSettings.vitest.js`
- `tests/e2e/archive-bots.spec.ts`
- `tests/e2e/instructions.spec.ts`
- `tests/server/botAdditions.integration.test.js`
