# Chats and their members

Everything in a home happens in chats (D-112): a chat holds any of the home's people and bots, is Public or Private from
the moment it's made, and is the one thing that decides who can open what is said and made in it. A chat is a room, or
a direct chat: a person's chat with a bot, or the chat between two people, each Private and readable only from itself
(D-117). This boundary owns the chat list, New room, joining (opening a faded Public room, or writing in it) and leaving, Invite, a chat's people and bots,
renaming, archiving and deleting, each person's own place in a chat, who is typing in it, the direct chats a bot's or a person's Message
opens, the home's everyone chat, and search across the chats a person can open.

## Sources

- Main: `packages/bots/src/server/chatMembers.js`
- `packages/bots/src/server/personBlocks.js`
- `packages/bots/src/server/records/blockRepository.js`
- `src/components/mercbot/MercbotBlockedPeople.vue`
- `src/components/mercbot/useBlocks.js`
- `packages/bots/src/server/chatInvites.js`
- `packages/bots/src/server/roomInvites.js`
- `packages/bots/src/server/records/chatInviteRepository.js`
- `migrations/20270223120000_chat_invites.cjs`
- `migrations/20270224150000_messages_for_user.cjs`
- `packages/bots/src/server/chatLeader.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/botsService.js`
- `packages/bots/src/server/BotsFeature.js`
- `packages/bots/src/server/types.js`
- `packages/bots/src/server/botRows.js`
- `packages/bots/src/server/botsError.js`
- `packages/bots/src/server/botLibrary.js`
- `packages/bots/src/server/records/chatRepository.js`
- `packages/bots/src/server/records/sharedChatRepository.js`
- `packages/bots/src/server/records/builderSeats.js`
- `packages/bots/src/server/botChat.js`
- `packages/bots/src/server/records/sectionRepository.js`
- `packages/bots/src/server/records/rowPolicies.js`
- `packages/bots/src/server/records/directory.js`
- `packages/bots/src/server/records/recordRows.js`
- `packages/bots/src/server/records/tableResources.js`
- `packages/bots/src/server/records/BotRecordsFeature.js`
- `packages/bots/src/server/records/messageRepository.js`
- `packages/bots/src/server/records/searchSchemas.js`
- `migrations/20261122120000_chats_core.cjs`
- `migrations/20261122150000_chat_mentions.cjs`
- `migrations/20261122160000_chat_bots_join_in.cjs`
- `migrations/20261123120000_rooms_people_bots.cjs`
- `migrations/20261124120000_bots_join_in_on.cjs`
- `migrations/20270124120000_everyone_chat_for_every_home.cjs`
- `packages/bots/src/server/handOverNotes.js`
- `src/components/mercbot/chatsApi.js`
- `src/components/mercbot/useChatTyping.js`
- `src/components/mercbot/MercbotTypingDots.vue`
- `src/components/mercbot/chatMenus.js`
- `src/components/mercbot/chatDirectory.js`
- `src/components/mercbot/chatPlace.js`
- `src/components/mercbot/chatView.js`
- `src/components/mercbot/MercbotNewChat.vue`
- `src/components/mercbot/useNewChat.js`
- `src/components/mercbot/MercbotInviteDialog.vue`
- `src/components/mercbot/roomInvitations.js`
- `src/components/mercbot/MercbotInvitedFigure.vue`
- `src/components/mercbot/MercbotChatDetails.vue`
- `src/components/mercbot/MercbotChatList.vue`
- `src/components/mercbot/MercbotChatPanel.vue`
- `packages/bots/src/server/records/publicRoomRepository.js`

## Public contract

**What a chat is (D-112, R1, R2).** A chat is a `conversations` row of its home, `kind` `public` or `private`, chosen
when it's made and never changed. Its members are people (`chat_people`, each with their own place in it) and bots
(`chat_bots`, "this bot in this chat", which everything a bot runs in a chat hangs off: its reply runs, goal, to-do
list, job notes, computer, browser state, commands, routines, watches, app jobs and follow-ups). Everything said in it
is a `messages` row written by a person (`author_user_id`), a bot (`author_bot_id`) or Mercbot itself (neither). A
person's sidebar sections are `conversation_sections`. The migrations keep these rules in the database: a person's
chat with a bot names one person and one bot (`ux_conversations_direct`); a chat between two people names them both,
the lower id first (`direct_user_id < direct_person_id`, one per pair in a home, `ux_conversations_person_direct`); a
direct chat names a bot or a person, never both, has no title, and is Private (`conversations_direct_private_check`);
an app's chat (`app_id`, one per app) and the everyone chat (one per home) are Public. A **room** is any chat that
isn't a direct chat.

**A person's Making apps chat** (D-313, the owner, 19 Dec 2026, `records/chatRepository.js` `makingApps`):
`conversations.making_apps_bot_id`, the bot that makes the person's apps there, with its maker `made_by`
(`migrations/20270211120000_making_apps_chats.cjs`, one per person and bot, `ux_conversations_making_apps`), Private
(`conversations_making_apps_private_check`), titled "Making apps", the person and the bot its members, made on first
use (two first uses at once make one), its person told of it in their list (`makingApps.js` `open`). It is a room as
any private room is, in the person's chat list. It is the home's main bot's, when that bot is the Builder too: a person's
own turn there, or a round of their goal, is the bot's building turn (D-59's `build`, bot-tools.md), and an app asked of
the bot anywhere else comes here as its brief (`make_app_in_making_apps`).

**A person's chat with an app's bot** (D-147, `records/appBotChats.js`): `conversations.bot_app_id` with its maker
`made_by` (`migrations/20261208120000_app_bot_chats.cjs`, unique per home, app and person), Private, the person and the
app's bot its members, named after the app, made the first time the person opens it from the app (`appBotChat`, made
once) or an app's script tells them something. It isn't a room: the sidebar lists it under the app (shell-navigation's
Apps section). When the app's bot changes, the new one joins and the old one stays until someone removes it;
Other bots can be brought in (the card, or the app panel's +), at most 2 besides the app's bot (`chatInvites.js`
`APP_CHAT_GUESTS`, 409 `bots_app_chat_full`), and the panel shows each beside the app's bot with its × to take it out.
`appBotChat` answers whether the bot joined it now (`joined`: "made", "seated" or null), so the app's own bot
introduces itself once (D-148). An app's removal puts its chats away, its Builder's and every person's with its bot,
archived at the moment it was removed (`putAwayAppChats`, the home's system context, a chat archived before left as it
was), and bringing it back brings back those (`bringBackAppChats`, by that moment, D-149). In this chat, and only here,
the bot only helps with the app and what's on the person's screen (D-204, `botAgent.js` `appInstructions`, after its
template's instructions, which it wins over): it asks no setup questions and puts no question card to set itself or the
app up, runs no Getting started skill and offers no routine; when what's asked needs setting up first, it does what it
can and says in one line that it can set it up in the person's own chat with it, under Bots.

**Who can open a chat** is decided in one place, the row policies (`records/rowPolicies.js`): everyone in the home
opens a Public chat, now and later; a Private chat is opened only by its people. Everything keyed to a chat (its
messages, members, routines, requests, follow-ups, and the computers, files, commands, watches and app jobs of its bots)
is reached only where the chat is. A chat a person can't open answers 404 everywhere, as one that isn't there (`bots_chat_not_found`, "That chat isn't
there, or it's private.", never saying which). Bots
are the home's: everyone in it reads every bot. An anonymous caller reads no chat. The model's reader, which every
bot turn reads through, is described in `genesis/program/bots/turns.md`: from any other chat it never reaches a
direct chat (`readable_from`, `migrations/20261123120000_rooms_people_bots.cjs`), so no other person, no bot elsewhere
and no bot's memory reads a person's chat with a bot or a chat between two people.

**Who may change what.** Anyone in the home makes a room, and joins a Public room by writing in it. Anyone who is one
of a room's people adds people of the home (403 `bots_chat_join_first` otherwise). Bots of the home that aren't
archived are invited into a Public room, and taken out, by anyone in the home, and into a Private room by its people.
The room's maker and the home's owners and admins remove people, rename, archive and delete it (403
`bots_chat_manage_forbidden`); only a Public room is archived, for everyone in it, while each person hides a Private
chat for themselves (their place's `hidden`). Anyone leaves. A direct chat takes no more members and no title (409
`bots_chat_direct`: "A private chat with a bot is one person's with one bot. Continue with others to bring others in.", or for a
chat between two people "A private chat between two people takes nobody else."). An archived chat is read-only: every write but unarchive, delete, leave, taking a bot out, the
person's own place and read point answers 409 `bots_chat_archived` "This chat is archived. Unarchive it to continue."
(`registerRoutes.js` `guard`, which also answers 404 for a chat or bot of another home).

**Routes** (all under `/api/w/:workspaceSlug`, for a member of the home; each change tells everyone in the chat, and
anyone it took out, a `chat` event `{ chatId, change, homeId }` on bot events, `change` one of created, members, renamed,
settings (its bots joining in), archived, unarchived or deleted; a Public room's created, renamed, archived, unarchived
and deleted reach every active member of the home, from one read of them, so a room they aren't in appears and goes
without a reload. A person hears it in every home they have open, so each names the chat's home (`homeId`) and a page
acts only on its own home's, never asking its home's routes for another home's chat: `useChatEvents.js`):
- `GET …/chats` (`?hidden=1` for hidden ones, `?after=` the page before's `next`): `{ chats, sections, next }`, a page
  of the chats the person is in and that aren't archived (left out in the query, `records/searchSchemas.js`
  `inArchived`): their places 100 at a time, newest chat first, an order no chat moves in while the pages are read
  (activity would move them), with the everyone chat first in its page (the whole list's first while it's one page);
  the first page also says how many archived chats they're in (`archivedCount`, counted in the query). `next` is null
  on the last page. The page (`chatsApi.list`) reads every page and arranges the chats itself.
  `?archived=only` answers `{ chats, next, archivedCount? }`, a page of their archived chats alone, hidden or not, in
  the same order (the first page with the count): what the sidebar's Archived chats reads when it opens and on its
  "N more" (`useArchivedChats.js`); with `&q=`, those whose title has its letters in order, in any case (the search
  palette's), and with `&ids=<id,…>` (up to 100), those of these chats (which drafts' chats are archived,
  `useDrafts.js`, asking about every unlisted draft 100 at a time and keeping them all when a request fails). Each chat is one `ChatView` (`types.js`):
  its kind, title, everyone, direct bot, the other person of a chat between two (`directPerson`), app, maker, onboarding step, archived time, latest activity, people
  (`{ userId, name }`), bots (`{ chatBotId, botId, name, color, shape, archived, waitingTask }`), the person's place
  (`{ readUpTo, unread, mentioned, pinPosition, sectionId, hidden, muted }`, null when they aren't in it) and its latest
  previewable message with a plain-text `preview`; the same reads for every page, whatever its chats. Sections are
  `{ id, name, position, collapsed }`.
- `GET …/chats/public` (`?after=` the page before's `next`): `{ chats, next }`, a page of the home's Public rooms the
  person isn't in (no direct chat, none archived), 100 at a time, newest made first, an order no room moves in while
  the pages are read, each page going on from the last room it read, so a room deleted meanwhile neither repeats rooms
  nor stops the paging: the rooms the sidebar lists faded. The same reads for every page.
- `GET …/chats/shared?withBot=<botId>` or `?withPerson=<userId>` (exactly one, else 400 `bots_shared_needs_one`;
  `&after=` the page before's `next`): `{ chats, next }`, a page of the person's own hidden or archived chats (their
  place `hidden`, or the chat archived) that bot (a seat of it) or person (a place of theirs) is in too, 20 at a time,
  newest chat first, an order no chat moves in while the pages are read: what a member's card adds under "Show hidden
  and archived" (`genesis/program/bots/team.md`). Narrowed in one statement (`records/sharedChatRepository.js`), then
  the page's chats and the person's places in them, each a `ChatView` as the list's, the same reads for every page. A
  bot that isn't the home's answers 404 `bots_bot_not_found`, a person who isn't an active member of it 404
  `bots_person_not_found`.
- `POST …/chats {kind?, title, people?, bots?}`: a new room (New room's Create room), Public unless `kind` is `private`
  (D15), named (trimmed, up to 80 characters; 400 `bots_chat_needs_title` "Give the room a name."), its maker among its
  people, with the people (active members of the home, else 404 `bots_person_not_found`) and bots named, up to 200 of
  each (400 `bots_chat_too_many`). In the same transaction its maker's start line is written: "<Name> started this
  room.", an event line by the maker (`body.event: "room_started"`), drawn as a centred line, which counts as the
  room's activity and which no bot answers or decides on (only a person's text message starts a reply). Chats made
  elsewhere (direct chats, the welcome chat, an app's Builder chat, the everyone chat) don't come this way.
- `POST …/chats/:chatId/messages` by a person of the home who isn't in a Public room seats them in it in the message's
  own transaction (`records.chats.joinByWriting`), and everyone in it hears: writing is how a person joins a room. A
  Private chat they aren't in is a 404.
- `GET`, `PATCH {title?, botsJoinIn?}` and `DELETE …/chats/:chatId` (`botsJoinIn`, a boolean, by whoever may rename
  it, never in a direct chat: D-115, `bots_join_in_invalid` for another value; with neither field nothing changes); `POST …/archive` and `…/unarchive`, `…/join` (a Public room
  only; a Private one is 404, an archived one 409 `bots_chat_archived`; the page calls it when the person opens a faded
  Public room that isn't the everyone chat or archived, `useRoomJoin.js`, following the chat shown, so a room just
  left stays left while it's open; a chat's news, `messages` and `working`, goes only to its people, so a faded room
  sends nothing until it's joined, D-125), `…/leave`; `POST …/people {userId}` and
  `DELETE …/people/:userId` (someone who isn't in the room, or an id that's no one, changes nothing and tells no one);
  `POST …/bots {botId}` and `DELETE …/bots/:botId` (an archived bot can be taken out). A bot
  taken out of a chat takes its runs and watches there with it; the chat's computer stays the chat's; where it led, the
  next bot is chosen, with a line; and its routines there move first to the bot that leads once it's gone (`chatLeader.js` `botLeaves`; with no bot left they wait in
  the chat, paused, for the next bot that joins, `genesis/program/bots/routines.md`). `PUT …/leader {botId}` chooses the chat's leader (D-197; by whoever may invite bots there; 404 `bots_not_in_chat`,
  409 `bots_bot_archived`): the bot that alone uses the chat's computer and runs its routines, with a line "<Bot> leads
  this chat now: it uses the chat's computer and runs its routines.", the others' routines moving to it (`routinesToLeader`,
  "The routine(s) "…" run(s) as <Bot> now, as it leads this chat."). Without one chosen, or once the chosen one goes, the
  chat's first bot that isn't archived leads (`records/leader.js` `leaderIn`); every chat view carries `leaderBotId`. A
  bot archived or deleted where it leads passes the lead to the next bot, chosen so it keeps it (`leadershipPasses`),
  and one coming back from the archive leaves the lead with the bot leading meanwhile (`leadershipStays`); the chats
  whose lead passed hear `chat` and `messages` (`tellLeadChanges`). A bot invited into a room reads it
  from its seat's start (`chat_bots.reads_from_message_id`, `records/seatWindows.js`): the room's 30th-newest message,
  or its beginning (null) when it has 30 or fewer, or its first hand-off's card there when that is earlier (D-291,
  `startsFor`, whose line then says "<Bot> joined. It reads from its first hand-off here. Ask it to read further
  back."). Those new to the room are named in one event line by whoever added
  them, "<Name> added Kim, Lee and Chef." (`members_added`, theirs as a room's start line is, so it's news to the
  others; D-241, `chatInvites.js`); when the room had more than 30, a line of Mercbot's own (no one's, so it marks
  nothing unread) says "<Bot> joined. It reads the last 30 messages; ask it to read further back.", in the same
  transaction. Whoever goes is named too, in one transaction with the change, under the chat's lock: "<Name> removed
  Kim." (`members_removed`), "Kim left." (`member_left`) and "<Name> removed Chef." (`bot_removed`, before the lines a
  bot's going writes), the people still in it hearing `messages`; a chat deleted by its last person leaving, or someone
  who wasn't in it, writes nothing (`chatMembers.js` `personGoes`, `botTakenOut`). A bot invited again after it left gets a fresh start (`genesis/program/bots/turns.md`). Each answers `{ chat }`, except leaving a Private chat (`{ left: true }`, it's
  no longer theirs to read) and a deletion (`{ deleted: true }`). Deleting a public chat makes its bots forget it at
  once (`genesis/program/bots/knowledge.md`, D-113); leaving or archiving a chat keeps what they remember.
- Archiving (plan 5.1): a Private room answers 409 `bots_chat_private_archive` ("A Private room isn't archived: hide
  it from your sidebar instead."), a chat with a person or a bot the same code ("A chat with a person or a bot isn't
  archived: it stays in your sidebar."), the everyone chat 409 `bots_chat_everyone` ("The home's everyone chat isn't
  archived: everyone in the home is in it."), and a chat already as asked is
  answered unchanged. In one transaction, its bots' routines and watches there are paused, with a "Paused while
  archived" line naming them ("This chat was archived, so its … paused. They stay paused when it's unarchived: resume
  them in Settings → Recurring tasks.", `workPause.js` through the turns' `pauseWork`; each watch keeps that its chat was archived as why it's
  paused, `genesis/program/apps/automation.md`), and then it is archived. Unarchiving leaves them paused.
  A chat archived before this rule, Private or not, can still be unarchived.
- A Private chat whose last person goes is deleted with everything in it (nobody could open it any more); a Public
  room with nobody left stays, listed faded for everyone, and its maker can still rename, archive and delete it. Deleting a
  chat deletes its people, bots, messages and everything keyed to them, and then (`computer.chatRemoved`) puts its
  bots' computers to sleep and removes its folder, its computers' folders and its command outputs from where the
  home's files are kept; a failure is left to the computers' hourly sweep.
- `PATCH …/chats/:chatId/place {pinned?, sectionId?, hidden?, muted?, unread?}`: the person's own place, only in a chat
  they're in (404 `bots_chat_not_in`, "You aren't in this chat."); `pinned: true` pins it last. `POST …/read {messageId}`
  marks it read and moves their read point (`read_up_to`) on to that message, never back: an older message (another
  tab's) or none leaves it where it is (`records/chatRepository.js` `markRead`); in a chat they aren't in, 404
  `bots_chat_not_in`. `POST …/chats/read {chatIds}` (amazing mode's Mark all seen): up to 200 chat ids, each once
  (none, or more, 400 `bots_chats_read_invalid`), the person's own unread places in them read and their "@" cleared in
  one UPDATE under their own rights, whatever their number (another person's place, or a chat they may not read, is never
  touched; `records/chatRepository.js` `markReadMany`), and their pages told once, of the chats that changed; answers
  `{ ok: true }`. `POST …/typing {typing}` (only one of the chat's people, else 403 `bots_chat_join_first`, checked
  before what was sent; then true or false, else 400 `bots_typing_invalid`; at most 120 a minute per client address, past which JSKIT
  answers 429) tells the chat's other people at once, as a `typing` event `{chatId, userId, typing}` on bot-events, and
  keeps nothing. A page says so at the person's first word in the box and again every 3 seconds while they type, and
  that they stopped when they send, empty it, pause for 5 seconds, or leave the chat; opening a chat with a draft isn't
  typing, and a chat with nobody else hears nothing. The others' pages show it for 7 seconds after the last word unless
  told again: a pill over the bottom of the chat, by the box, so nothing moves ("Ana is typing", "Ana and Max are
  typing", "Ana, Max and Lee are typing", "Several people are typing", with dots that rise in turn, still for people
  who ask for less motion), and dots on the chat's row in the sidebar (`useChatTyping.js`). `PUT …/chat-pins {chatIds}` reorders their pinned chats in one statement (409
  `bots_pins_changed` when the pinned chats aren't exactly those). `POST …/chat-sections {name, chatId?}` makes a
  section (from a chat, directly above it, holding it), `PATCH …/chat-sections/:id {name?, collapsed?}`, `POST
  …/move {direction}` and `DELETE` (its chats go back to the list's main part). Each answers only what it changed,
  never a page of the list, which would drop the hidden chats and those past its first page the page has: the pins
  `{ pins }` (their ids in order), a section made `{ sections, chat? }` (the chat it holds), a move `{ sections }`, a
  delete `{ sections, chatIds }` (the ids of every chat it held, archived ones too, which the page may not have read,
  so Undo makes the section again with all of them); the page takes those into the list it has (`useSidebarCommands.js`). A section is
  its person's own in its home: another person's, one in another home, or an id that is none is 404
  `bots_section_not_found` and stays as it was.
- `POST …/bots/:botId/direct`: the person's direct chat with a bot, Private and readable only from itself (D-117),
  made on first use (one per person and bot: two first uses at once make one), where the bot then introduces itself
  (`genesis/program/bots/onboarding.md`). Every chat with a bot is made this way (`records.chats.direct`): a bot's
  Message, the welcome chat, a new bot's greeting, an Apps hand-off. Another person gets 404 on it and on everything
  keyed to it, and search never returns it.
- `POST …/bots/:botId/making-apps` (D-313): the person's Making apps chat with a bot, made on first use, as its page shows
  it (`botsService.js` `makingApps`): Create an app's, when the home's Builder is its main bot.
- `POST …/people/:userId/direct`: `{ chat }`, the person's chat with another person of the home (People, a person's
  Message), Private and readable only from itself, with no bot, made on first use: an insert that skips the pair when
  it's there, then a read of it, both seated in the same transaction, so two first uses at once make one; someone who
  left it is seated again. 404 `bots_person_not_found` for someone who isn't an active member of the home, 400
  `bots_direct_self` "You can't start a chat with yourself." for themselves. Adding anyone to it, or renaming it, answers 409 `bots_chat_direct`;
  either person may leave it, and it is deleted once both have. The chat view names the other person (`directPerson`,
  `{ userId, name }`, one read of names for any number of such chats). Someone the other person blocked gets 409
  `bots_person_blocked` "You can't message this person." (D-227).
- **Blocking (D-227).** `GET …/blocks` (`{ blocked, people, others }`: the caller's own list, with names, and whether anyone else is in
  the home), `PUT …/blocks/:userId`
  and `DELETE …/blocks/:userId` (`{ blocked }`), any member, for another active member of the home (400
  `bots_block_self`, 404 `bots_person_not_found`); `person_blocks` (`records/blockRepository.js`, the home's rows as
  `chat_people` are, one per blocker and blocked person), served by `personBlocks.js`. The blocked person can't start a
  direct chat with the blocker or write in the one they have (`chatMembers.js` `personDirect`, `botChat.js`
  `sendMessage`), react to the blocker's messages (`botChat.js` `react`) or bring the blocker into a room (`chatMembers.js`
  `create`, `chatInvites.js` `addMembers`: 409 "You can't add someone who blocked you."); their "@" doesn't mark the blocker (`sendMessage`, one read of who among those named blocked the
  writer) and their messages queue no notification for the blocker (`pushQueueRepository.js` `notePostedEach`, one read
  when people wrote the messages). The blocker's screen hides their messages behind "Show" (`MercbotTimeline.vue`,
  `useBlocks.js`); Block and Unblock are on the person's card (`MercbotMemberCard.vue`), and Settings → General lists
  them (`MercbotBlockedPeople.vue`), only in a home with someone else in it or someone blocked. Nobody is told.
- A message by someone marks the chat unread for its other people and counts as its activity
  (`records/messageRepository.js` `append`); a bot's message written with one person's (a room's opening brief, with
  its maker's start line) isn't news to that person either. Mercbot's own lines count as its activity too
  (`appendLines`) but mark nothing unread.
- **A line for one person** (`messages.for_user_id`, from `body.forUserId` as it's written): where Mercbot took them, the
  card he opened, their preference changes, their own place's changes in a room (`placeTools.js`, `assistantTools.js`,
  `roomTools.js`). Only that person reads it: the timeline, a page's catch-up, the messages around one, the chat list's
  preview and search add "for nobody, or for me" to every person's read, and a read with no person (a system context's)
  gets the lines for everyone alone; the chat's bots, reading what happened in the chat, read it too. It marks the room
  unread and is pushed for that person alone (`records/pushQueueRepository.js` `pushRecipients`); a bot's line for one
  person leaves the others' places as they were. Their account going takes their lines with it.
- **The messages around one message (D-286).** `records.messages.messagesAround(chatId, messageId, { before, after },
  options)` answers up to `before` messages just before it and `after` just after it, each oldest first, with the
  message (null when it isn't in that chat); each side 0 to 100, else a RangeError; three reads of at most a page
  however long the chat, through the call's options (a member's in chats they read, a system context's in any home).
- **Mentions (D-114).** A message that mentions some of the chat's other people (`body.mentionedPeople`,
  `genesis/program/bots/turns.md`) sets their place's `mentioned_at` in its transaction, in one UPDATE for all of
  them, where it isn't set (`records.chats.markMentioned`); reading the chat or marking it read clears it, as it
  clears `unread`, and nothing else sets it (`PATCH …/place` doesn't take it). The place answers `mentioned`, and the
  chat list shows "@" (labelled "Mentioned you") on the chat's row and tile in place of the unread dot.
- **Continue with others (D-114).** `POST …/chats/:chatId/hand-over-note` answers `{ note }`, the direct chat's bot's
  note for the people it goes on with: only for a direct chat (409 `bots_chat_not_direct`) and its own person (403
  `bots_chat_not_yours`), a write the guard refuses in an archived chat and a paused home (402 `work_paused`), and 409
  `bots_bot_archived` for an archived bot. It reads the chat's newest page (100 messages) as people see it, each line
  "Name: what they said" with a card's one line and files by name, through the model's reader for the bot in that
  chat, never a transcript, trigger, summary or the bot's state there, in one billed call (`meter.track`, chat work);
  a chat with nothing said answers `""` without one (`handOverNotes.js`, an R12 row). A chat with a bot's header
  offers "Continue with others…" (a phone's too), which opens New room for it (`useNewChat.js` `continueWithOthers`):
  Public, "<Bot> comes along, and its note for the others is ready to send.", and the room's name. Create room makes the
  room with the bot in it (its maker's start line first), opens it, and puts the note in the message box unless the
  person has typed there, to read, change and send as their first message. Nothing links the new room to the direct
  chat, which stays as it was.

**The everyone chat** (O9, D-294). Every home has one, its default room: the home's first welcome makes it with the main
bot (`onboarding.welcome`, `records.chats.makeEveryoneChat`, once per home on `ux_conversations_everyone`), and
migration `20270124120000_everyone_chat_for_every_home.cjs` gave one to each home from before that had its main bot but
none. It is one Public chat with every active member in it and the main bot, titled with the home's name (cut to 80
characters, "Everyone" for a home with none), and everyone in the home hears it made. It is the first row of everyone's Rooms, in no section, with a pin mark (D-135), and counts as pinned
for each of them, with no position; `pinned` doesn't move it, and it is never among a person's pinned chats. Nobody leaves it or is taken out of it, and it isn't archived or deleted, but by leaving the home; its bots can be
taken out. The page offers no Leave, Unpin, Archive, Unarchive or Delete for it (`chatMenus.js` `chatRights`); the
server refuses each with 409 `bots_chat_everyone` saying what was refused and why ("Everyone in the home is in this
chat: you leave it only by leaving the home.", "…so no one is taken out of it but by leaving the home.", "The home's
everyone chat isn't archived…", "The home's everyone chat can't be deleted…").

**The home's people changing** (R2). JSKIT tells the bots when a home's members change (`BotsFeature`,
`homeChanged`): whoever joined is seated in the everyone chat, with a line of theirs there, "Kim joined.", written with
the seat (one each, never again on a later sync, and none for those seated as the everyone chat is made); whoever left first has the routines and watches they
made paused with a "Paused: its maker left" line in each chat (they ran as them, R4, `workPause.js`), then is taken out
of every chat (`records.chats.personLeft`), and their Private chats with no one else are deleted with their computers
and files. Their messages stay, under their name. Everyone in a chat that changed hears, the person who left too; a
failure is caught up at the home's next change of people. `records.chats.personJoined` seats someone in the everyone
chat for a copy built on Mercbot that adds people its own way.

**Search** (`GET …/search?q=`, `botLibrary.js` `search`), across the chats the person can open that aren't archived:
with no query, nothing; with a query, up to 20 routines whose name has its letters in order (as the palette matches;
the earliest first letter first, then by name), each with its bot and chat ("Paused" for its schedule while it's off);
with a query of two characters or more, also up to 5 messages containing it (earliest match in the
text first, each with its author and chat), the things bots made whose name holds the words, and up to 5 of the home's
views by name (every view is the home's, whichever chat made it, D-66), views first. Each result names its chat (a
chat with a bot by its bot, a chat between two people by the other person), which it opens. A fixed number of reads,
whatever it finds.

**New room** (`MercbotNewChat.vue`, `useNewChat.js`; Rooms' +, "+ New room" while there are none, Ctrl+Alt+G, the
palette). Title "New room". Two choices, Public chosen by default: "Public", "Everyone in <home> can open it, and its
bots remember what's said here in their other chats.", and "Private", "Only its members can open it, and nothing in it
reaches other chats.", with "You can't change this once the room has started." under them (`chatView.js`
`KIND_MEANS`); then a required "Name" (up to 80 characters, "For example, Kitchen renovation"), with the server's 400
shown under it, keeping what was typed meanwhile, and Cancel and Create room ("Creating…"). Create room makes the room with only its maker in it and opens it (a refusal shows the server's words, any other failure
"The room didn't start. Try again."), then
opens Invite, Public or Private (none after Continue with others, whose bot comes along). On a phone it fills the screen.

**Invite** (`MercbotInviteDialog.vue`, `chatMenus.js` `inviteChoices`; the room's header, and right after New room makes a
room). In a Private room, "Invite": the home's people and active bots not in it yet ("People and bots", people
first, then bots, each by name), with "Whoever you invite to “<room>” sees everything said here, from its start."; in a
Public room the person is in, "Invite" too, people and bots, with "Everyone in the home can open “<room>” already.
Whoever you invite joins it, so it's in their list; a bot answers here." (the person added joins it: it's in their list,
not faded, and they hear what's said); someone reading a Public room without being in it gets "Invite a bot": its
active bots not in it ("Bots"), with "Everyone in the home can open “<room>” already. A bot you invite answers here, and
can be taken out again." Who may add a person is the room's own people, in any room but the everyone chat
(`chatRights` `addPeople`; the server's `addPerson` requires the caller in the chat). Picks are chips in one field that filters on the page over
the home's people and bots already loaded (`useTeam.js`); its Invite button sends them all in one `POST …/chats/:chatId/members
{people, bots}` (`chatInvites.js`): people by someone in the room, bots by whoever may invite them, each checked
before anything sent is (`requireInChat`, `requireMayInviteBots`: a refusal, 403, tells no limit), then up to 200 of each
(400 `bots_chat_too_many`; none, 400 `bots_chat_add_none`), every one or none, in one transaction and the same
statements however many, a line for each bot that reads only the latest messages, and one notice to the room's people.
`POST …/people {userId}` and `POST …/bots {botId}` add one the same way.
Neither shows in a direct chat.

**Someone new, invited from a room** (amazing mode, D-322; journey J10; `roomInvites.js`, `roomInvitations.js`): in a
copy that turns home invitations on (`config/extensions.js`), Invite offers the room's own people who manage the home
"Invite someone new by email". That sends the home's one invitation through JSKIT's own route, with its checks of who may
invite and the copy's limits, then `POST …/chats/:chatId/invites {inviteId}` keeps which room it brings its person into
(`chat_invites`: the home, the room, the invitation and who sent it, one row an invitation, each going with its home,
room, invitation or inviter; JSKIT's `workspace_invites` has no room of its own). `GET …/chats/:chatId/invites` answers
the room's invitations' ids (`{ inviteIds }`) to its people. Both need a room the caller can open (404 otherwise) and is
one of the people of (403 `bots_chat_join_first`), never a direct chat or the everyone chat (409 `bots_chat_everyone`),
and a POST without an invitation's id is 400 `bots_chat_invite_missing`. Only an invitation of this home still pending
and not past its time, sent by the caller, brings someone in (JSKIT's `workspaces.core` invitations' records,
`findPendingByIdForWorkspace`, `roomInvites.js` `inviteToRoom`): another home's, another person's, a withdrawn,
answered or expired one is the same 404
`bots_chat_invite_not_found` ("That invitation isn't there: send it again."), nothing kept, so nobody learns which ids
are pending. The rows of invitations no
longer pending are forgotten, in one read of the home's pending invitations, as the room's people read its invitations
(unless their person joined the home by it and waits to be added) and at the home's next change of people. Once the person joins the home by that
invitation, the home's change of people (`botsService.js` `homeChanged`, `joinInvitedRooms`) adds them to the room by
the room's own Invite as the one who invited them, so the room says who added them and calls them in, and the row
goes. If the inviter can't add them any more (they left the room, it went, someone blocked them) they join the home
alone. Until they join, the room's picture shows them greyed with an envelope (`MercbotInvitedFigure.vue`): the room's
invitations matched with the home's own list of those still open, which only its owners and admins read.

**Chat details** (`MercbotChatDetails.vue`; a room: a chat with a bot shows its bot's card, a chat between two people
the other person's). Its title,
with a rename pencil for whoever may, "Public" or "Private" (" · Archived") and what that kind means; tabs "Chat",
"Files" (the chat's folder, labelled "This chat") and "Computers" (`genesis/program/computer/bot-computer.md`). The
Chat tab lists "People" (each opens their card in Details, with an arrow back to Chat details in place of Close,
`useShellAddress.js` `backToChat`; "(you)"), with an × for whoever may remove them, "Bots" (" ·
archived", with an × for whoever may take a bot out: anyone in a Public room, its people in a Private one), "Recurring tasks" (the chat's routines on the shared row, with "See all, with what they cost →" to Settings →
Recurring tasks filtered to the chat, D-323; `genesis/program/bots/routines.md`), and Leave room (`chatMenus.js` `leaveLabel`; as the labelled, outlined **Leave room** button in the
header of a Public room the person is in, "Leave" on a phone, asking the same question, D-125), Archive (a Public chat) or Unarchive,
Hide from sidebar (a Private chat the person is in and hasn't hidden) and Delete room (Delete chat for a direct chat, `chatMenus.js` `chatWord`) for whoever may. Taking a person
or a bot out with its ×, Hide from sidebar (here or on a row) and a section's Delete act at once and say so in the
snackbar with Undo, which adds them back, shows the chat again, or makes the section again in its place, folded as it
was, with its chats (`useSidebarCommands.js`, the shell's `notify(message, action)`); the everyone chat says "Everyone in <home> is in this chat, for as long as they're in the home."
Under Bots, a chat with bots shows **Bots join in when useful** (D-115, the chat view's `botsJoinIn`, on by default,
D-129: every live bot reads every message and replies when it has something useful to say, `genesis/program/bots/turns.md`),
a switch for whoever may rename it (`chatRights` `joinIn`), with "On: a bot may reply without being called. Off: only
when called, then it listens for 30 minutes."; for anyone else it is shown but disabled, with "Only the person who
started this chat and the home's owners and admins can change this." Off, in a chat of several people, a bot not awake
(D-174, `asleepNote.js` `asleepBots`, from the messages the page has, the clock moving each minute) reads "· asleep"
after its name, and the timeline says "<Name> is asleep. @<Name> to wake it up." once, centred, under the person's
first message that calls no bot ("bots" as a word calls them all, D-316) after the bot they were talking with fell
asleep (`withAsleepNotes`; again only after
it wakes and sleeps again).

## Implementation map

- `records/chatRepository.js` `chatReaders`: everyone who can open a chat, with their role in the home (the readers a
  bot's tool calls and watches pass to the apps' data gate), in one statement: the home's active memberships, kept to the
  chat's people still in the home for a chat of its own people (`whereExists` over `chat_people`), so a private chat of
  2 reads 2 rows at a home of 1,000 members. `roleIn` and `isHomeMember` are one read of the person's own membership
  (`membershipIn`), and `managersIn` the home's owners and admins in one statement (`managersOf`).

## Proved by

- `tests/server/chatMembers.integration.test.js`
- `tests/client/chatNewsRequests.vitest.js` (news of another home's chat asks this home's routes for nothing)
- `tests/server/inviteIntoRoom.integration.test.js` (someone invited from a room joins it, added by who invited them, once they join the home; only this home's invitation still pending; a withdrawn or expired one's room forgotten)
- `tests/server/markReadMany.integration.test.js` (Mark all seen: the person's own places alone, up to 200, one request's cost for thirty rooms as for one)
- `tests/server/linesForOnePerson.integration.test.js` (a line for one person: read, unread and pushed for them alone, read by the chat's bots)
- `tests/server/chatSections.integration.test.js`
- `tests/server/botsQueryCounts.integration.test.js`
- `tests/server/homeMemberReads.integration.test.js`
- `tests/server/sharedTuckedAway.integration.test.js`
- `tests/server/rooms.integration.test.js`
- `tests/server/chatVisibility.integration.test.js`
- `tests/server/chatsSchema.integration.test.js`
- `tests/server/firstUse.integration.test.js`
- `tests/server/botsRouteGuard.test.js`
- `tests/server/botRecordsScoped.integration.test.js`
- `tests/server/messagesAround.integration.test.js`
- `tests/server/botLibrary.integration.test.js`
- `tests/client/newChat.vitest.js`
- `tests/client/inviteDialog.vitest.js`
- `tests/client/chatHeader.vitest.js`
- `tests/client/chatDetails.vitest.js`
- `tests/server/joinInChats.integration.test.js`
- `tests/client/chatDirectory.vitest.js`
- `tests/e2e/chats-people.spec.ts`
- `tests/e2e/chats-archive.spec.ts`
- `tests/server/archiveChats.integration.test.js`
- `tests/client/shellParts.vitest.js`
- `tests/server/acrossHomesReads.integration.test.js`
- `tests/server/botsNarrowReads.integration.test.js`
- `tests/server/homes.integration.test.js`
- `tests/server/personMentions.integration.test.js`
- `tests/server/continueWithOthers.integration.test.js`
- `tests/client/personMentions.vitest.js`
- `tests/e2e/people-in-chats.spec.ts`
- `tests/server/appBotChats.integration.test.js`
- `tests/server/roomLeader.integration.test.js` (the chat's leader chosen, passed on and the routines that follow it)
- `tests/server/appsRules.test.js` (the app chat's no-setup-questions rule, D-204)
