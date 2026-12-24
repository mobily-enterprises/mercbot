# Bots' tools in a chat

What a bot can do in a turn besides talking (D-20, D-31, D-42, D-77, D-93): its files and the office apps, pages,
pictures, charts and voice memos, its computer and the web, signing in, the home's connected accounts, Sedna, coding,
skills and teaching, and, in the person's own turn, Mercbot as their assistant in the app (`manage`, `help_search`,
`suggest_replies`). Every tool works in the chat the turn is in, for the person it works for, and never reaches what
that chat may not read (D12, D13, D14).

## Sources

- Main: `packages/bots/src/server/botTools.js`
- `packages/account/src/shared/fenced.js`
- `packages/bots/src/server/fileTools.js`
- `packages/bots/src/server/roomTools.js`
- `packages/bots/src/server/assistantTools.js`
- `packages/bots/src/server/placeTools.js`
- `packages/bots/src/server/hireTools.js`
- `packages/bots/src/server/botTalk.js`
- `packages/bots/src/server/commandTools.js`
- `packages/bots/src/server/webTools.js`
- `packages/bots/src/server/vaultLogins.js`
- `packages/bots/src/server/signInCodes.js`
- `packages/bots/src/server/signInSecrets.js`
- `packages/bots/src/server/codingTools.js`
- `packages/bots/src/server/cardTools.js`
- `packages/bots/src/server/vaultTools.js`
- `packages/bots/src/server/draftTools.js`
- `packages/bots/src/server/accountTools.js`
- `packages/bots/src/server/connectedApps.js`
- `packages/bots/src/server/googleApi.js`
- `packages/bots/src/server/googleApps.js`
- `packages/bots/src/server/googleDrive.js`
- `packages/bots/src/server/microsoftApps.js`
- `packages/bots/src/server/graphApi.js`
- `packages/bots/src/server/githubApps.js`
- `packages/bots/src/server/githubTools.js`
- `packages/bots/src/server/githubActions.js`
- `packages/bots/src/server/githubCommands.js`
- `packages/bots/src/server/records/githubRepoRepository.js`
- `migrations/20261123160000_bot_github_repos.cjs`
- `packages/bots/src/server/mailTools.js`
- `packages/bots/src/server/calendarTools.js`
- `packages/bots/src/server/driveTools.js`
- `packages/bots/src/server/connectorTools.js`
- `packages/bots/src/server/caldavApps.js`
- `packages/bots/src/server/carddavApps.js`
- `packages/bots/src/server/davCommon.js`
- `packages/bots/src/server/icsApps.js`
- `packages/bots/src/server/imapApps.js`
- `packages/bots/src/server/contactTools.js`
- `packages/bots/src/server/layerTools.js`
- `packages/bots/src/server/appEvents.js`
- `packages/bots/src/server/sednaTools.js`
- `packages/bots/src/server/sednaApi.js`
- `packages/bots/src/server/sednaActions.js`
- `packages/bots/src/server/sednaChanges.js`
- `packages/bots/src/server/records/turnRepository.js`
- `packages/bots/src/server/pictureMaker.js`
- `packages/bots/src/server/skillTools.js`
- `packages/bots/src/server/skills.js`
- `packages/bots/src/server/teaching.js`
- `packages/bots/src/server/botTeaching.js`
- `packages/bots/src/server/botActions.js`
- `packages/bots/skills/sign-in.md`
- `packages/bots/skills/pictures.md`
- `packages/bots/skills/coding.md`
- `packages/bots/skills/files-and-documents.md`
- `packages/bots/skills/writing-as-you.md`
- `packages/bots/skills/saving-skills.md`
- `src/components/mercbot/MercbotVoiceMemo.vue`
- `src/components/mercbot/MercbotRoomProposal.vue`
- `src/components/mercbot/MercbotHireCard.vue`
- `src/components/mercbot/MercbotUndoChip.vue`
- `packages/files/src/server/fileStore.js`

## Public contract

**Where a turn's tools come from** (`botTools.js` `buildTools`): every turn gets the file, page, picture, chart,
voice memo, card, draft, skill and request tools, the tools of the home's connected apps and the Apps tools
(`genesis/program/bots/app-tools.md`). Only the chat's leader (D-197, `leadsChat`: `directory.leaderOf`, read once a
turn by `botTurns.turnTools`) also gets the web tools on the chat's computer and the routine tools; another bot's
state note names the leader and tells it to @mention it with exactly what's needed on the computer, which gives the
leader its follow-up turn (R3), and a request's bot from outside the chat (O22) says it in its answer. Sign-in codes
and coding are offered to the leader only on the person's own turn (not work another bot asked for, a routine's run or an Apps task, which run without
them and can be set off by what others write, D-77); there the bot uses the secure form instead. The Builder making
apps (D-59's `build`: a person's own turn or a round of their goal, the welcome over, in its chat for making apps,
`botTurns.js` `buildsApps`) has the tools of that role alone (`buildTools` `buildsApps`): apps, tables, data, views,
files, scripts, templates, routines, the command line, memory, planning, asking other bots and `suggest_connect` (which
`calendars_link` offers when no calendar is connected), but no mail drafts, Vault, connected accounts (calendars, mail,
contacts, Drive, GitHub, Sedna), connected apps, web, sign-in code or coding tools. Its chat for making apps is a
Builder of its own's one-to-one chat with the person, and a main bot that is the Builder too (the Builder is the main
bot until an owner or admin picks another, `appBuilder.js`) the person's Making apps chat with it (D-313,
`conversations.making_apps_bot_id`). Its state note (`buildingLine`) says what it lacks and where each such job goes. A
bot asked with `message_bot` works from outside the chat (O22): it has the home's accounts, its drafts and changes
waiting on cards for the person, but no computer, and refuses sign-ins, coding and showing a Vault item in work
another bot asked for. So a Builder of its own passes a job with mail, calendars, contacts, Drive, GitHub or connected
apps with `message_bot` to the home's main bot (`homeBotJobs`' `main`), and for a web page, a sign-in, coding or a
Vault item tells the person to ask the main bot in their own chat with it or in a room; a main bot that is the Builder
too tells the person to ask it in its main chat with them or a room, where it has them, never passing a job to itself.
A Builder of its own's other turns (a room, led or not, an app's chat, its welcome, a request from another bot in a
chat or from outside it, a routine's run, an app's task, and a goal round outside its own chat) have one set of their
own (`buildTools` `buildersRole`): its role's tools and, where it leads the chat, the chat's computer, sign-in codes and
coding as any leader has, but still no mail drafts, Vault, connected accounts or connected apps. Its state note says so
beside the computer's lines (`buildersRoleLine`): such a job goes to the main bot with `message_bot`, and a Vault item
to the main bot's own chat or a room. A main bot that is the Builder too has that same role set in an app's chat
(`conversations.app_id`), its note sending such jobs to its main chat, and everywhere else (its one-to-one chat with
the person, rooms, its welcome, requests from other bots, routines, app tasks, and a Making apps chat's turns that
aren't a person's own) the main bot's set, as any other bot's: no Builder's own tools, no note on its work as the
Builder (`botTurns.js` `turnTools`' `isBuilder`, which `botAgent.js` `botNotes` reads), and one tool more,
`make_app_in_making_apps` (`makingApps.js`, `buildTools` `handOffApp`), in the bot's layer after the shared ones: an
app asked for, by the person or another bot for them, goes as its brief into the person's Making apps chat, made then
if need be, where the bot answers it by itself, building, and the line above its reply ("Started it in Making apps")
opens that chat. Its state note says first that it's the home's main bot, helping with everything, and its Builder too,
making apps only in Making apps (`builderLine`). Fewer tools cost less a turn and are chosen better; the model takes at
most 128 a call (D-42). Each kind of turn has one set, by role, never chosen turn by turn (the owner, 19 Dec 2026): a
provider's prompt cache matches a request from its start, and production's replies hit it for about 96% of their
input, so a tool list that changed from turn to turn would break it. The sets are: the main bot's and every other
bot's chats (a main bot that is the Builder too, with `make_app_in_making_apps`); the Builder making apps
(`buildsApps`); and the Builder's other turns (`buildersRole`). Each set is built in one order whatever the turn's
kind, the same word for word from turn to turn and from home to home; within it a turn varies only as every bot's do,
by leading the chat (routines, the computer, sign-in codes, coding), being seated in it (the command line, planning,
goals) and the tools its kind can't use (a person's turn's memory, `change_additions`, `start_room`, the assistant's
tools and goals; a
routine's `nothing_new`; a request's answers), the same variations as before, each its own kind of turn with its own
cached start. A Builder's role sets no longer begin with the shared start a warm-up sends (the home's accounts come
early in it), so those turns aren't warmed: they share their start with every home's Builder's turns of the same kind.
The main bot's set does begin with it, a main bot's that is the Builder too included: its one tool more,
`make_app_in_making_apps`, comes after the whole shared start, in the bot's layer, so it sends the warm-up's start in
every turn it acts as the main bot (its chats, rooms, routines and requests; `sharedStartAcrossHomes.integration.test.js`).
Counted at their most (every app connected, Sedna's tools and a self-hosted connector app's included, knowledge
searched, the memory, notes and goals), another bot's turns offer at most 126 (a person's chat with it inside an app):
125 a person's turn or a goal round in their own chat with it or a room it leads, 124 a request in a chat it leads, 111
a room another bot leads, 110 a request in a chat another leads, 107 a routine's run or an app's task, 101 a request
from outside the chat; a Builder of its own 89 making apps in its own chat and at most 101 in its other turns (leading a
room, an app's chat or its welcome; 100 a request in a chat it leads, 87 a room another bot leads, 86 a request in a
chat another leads, 83 an app's task, 82 a routine's run, 77 a request from outside the chat); and a main bot that is
the Builder too 89 making apps in a Making apps chat, 101 in an app's chat it leads, and elsewhere another bot's count
and one: 126 a person's turn or a goal round in a chat it leads, its welcome included, 125 a request in a chat it
leads, 112 a room another bot leads, 111 a request in a chat another leads, 108 a routine's run or an app's task, 102 a
request from outside the chat (`turnToolCount.test.js`). The person's assistant (below) is one tool, `manage`, with
`help_search` and `suggest_replies`, so that every kind of turn stays within the 128.
Every change that needs approval goes through approvals as an `ACTIONS` entry (`genesis/program/bots/turns.md`) and
leaves an event line.

**Files** (D-20, D-21, D13). A turn's paths are `/files/chat` (this chat's own folder), `/files/bot` (the bot's, in
every chat it's in) and `/files/shared` (the home's, for everyone and all its bots); the places are the files
subsystem's (`genesis/program/files/files.md`). `list_files` lists the three newest first (at most 300 per folder,
with `left` and `partial`), `read_file` reads documents, spreadsheets, slides and PDFs through the office apps, text as
it is (up to 32 MB, `TEXT_FILE_LIMIT`: a bigger log or CSV is refused, pointing at `head`, `tail` or `grep` on the
command line) and pictures by asking the vision model the bot's question; `app_help` and `use_app` (up to 40 steps a reply)
work the office apps; `send_files` attaches existing files as cards (reporting missing ones with the closest names);
`move_file` moves or renames inside one of the three folders; a move to another of them is refused, pointing at
`transfer_file` (D-120). In a Private chat the bot can't write to `/files/bot` or `/files/shared` (the files answer 403
`files_wider_needs_card`). `transfer_file {mode: "copy" | "move", from: {path, room?}, to: {folder, room?}}` copies
or moves a file or folder to another place: another of the bot's folders, or a room's or chat's `/files/chat` named by
`room` (the name the person sees it by); a folder named with a slash after it is that folder, named on the card by
its name. It checks a file of this place is there, then always asks on an approval card
for the person the bot works for, whatever approvals say (`ACTIONS.transfer_file`, `alwaysAsks`: "Copy <name> from
this chat to Home files?", "my files" for `/files/bot`, a room by its quoted name). Only that person answers it (403
`bots_waiting_for_other` for anyone else); their Go ahead runs the files' transfer (`files.transfer.transfer`,
`genesis/program/files/files.md`) as them with `confirmed: true`, a room resolved among the chats they can open
(`chatNamed`), and posts "Moved" or "Copied" with where it went, or "That didn't work" with the refusal's sentence.
Cards from before it (`share-file`, "Share it") still copy on their Yes.

**Rooms a bot starts** (D-122). In the person's own turn (not a routine's, a request's or an Apps task's run) a bot has
`start_room {title (1–80), kind: "private" | "public" (default private), bots: [name], people: [name], brief (up to
8,000 characters)}`, for a job that needs others, above all bringing in the home's Builder for a database or an app.
Names are resolved when it's called, as the model knows them: bots among the home's (case aside, each read by its name,
`directory.botNamed`; an unknown or archived one is a tool error the model sees), people among the home's active members
(case aside, one read of only those named, `chats.membersCalled`; an unknown or ambiguous name is a tool error). The proposing bot and the person are always members. It always asks on an
approval card for the person (`ACTIONS.start_room`, `alwaysAsks`: "Start the private room "<title>" with you, <people>
and <bots>?"), whose args carry the title, kind, `bots` and `people` as `{id, name}` and the brief, which the card shows
in full (`MercbotRoomProposal.vue`, and once the person said yes, the room to open): until the yes the brief, which may carry the chat's own words, is nowhere but on that card. Only that person
answers it (403 `bots_waiting_for_other`); "Don't do it" makes nothing. Their Go ahead makes the room as them through the
chats' create (`chatMembers.create`, the same as New room's), with exactly the card's members, in one transaction with
its two first messages: "<Person> started this room." and then the brief as the proposing bot's message (`body.brief`).
The brief is for one bot of the room (D-124, `briefFor`): the home's Builder when the card names it, else the first other
bot it names, kept on the card as `to`; the brief @-mentions it ("Mercbot, …" reads "@Mercbot, …", and a brief that
never names it starts with the mention) and is stored with its mention markers (`body.mentions`). Once the room is
made, that bot answers the brief there by itself, once, in the background (`botTalk.js` `briefAnswerer`, through the
replies' own turns, as a reply to the proposing bot that counts toward the bot-to-bot limit, turns.md); the proposing
bot doesn't answer its own brief, and a room with no other bot gets no reply.
The card gets `done: {chatId}` and shows "Open the room"; the chat gets "Started the room <title>". A bot archived or a
person who left the home since the card is refused by the create, and the chat gets "The room wasn't started" with why.
Beside it, a bot seated in the chat has `invite_bot {bot}` (D-291, `ROOM_ACTIONS.invite_bot`), which always asks the
person to bring one of the home's bots into this chat and adds it as them through Invite's add; what it reads and what
it refuses are in `genesis/program/bots/turns.md` (requests between bots). An app's chat isn't a one-to-one chat: the
card works there, and the app chat's note (`botAgent.js` `chatKindNote`) says to offer it when the person asks for
another bot. Files saved during a reply become a
`files` card after its text and come back to the model as a note of their paths; the state note lists the 12 newest.
An attached file is uploaded to `/files/chat/Uploads` and the message keeps its `path`; pictures (PNG, JPEG, GIF,
WebP, up to 10 MB) attached to the message being answered reach the model as images; HEIC is refused with a request
for JPEG or PNG. Commands (`run_command`, `check_command`, `read_command_output`) run on the bot's command line in
this chat with the same three folders, `/files/bot` and `/files/shared` read-only in a Private chat, and `/files/chat`
and `/files/shared` read-only for work another bot asked for (`commandTools.js` `readOnly`,
`genesis/program/files/shell.md`). Such work's file tools follow the same rule (D-112 amended 2026-12-12): its place is
the store's `asked` one (`botTools.js`), so `move_file`, `save_page`, `keep_page_copy`, `make_picture` (refused before
anything is checked or drawn), `make_chart`, `send_voice_memo`, a download or an export writing in `/files/chat` or
`/files/shared` is refused with 403 `files_asked_only_reads`, "This is work another bot asked for, so you only read
/files/chat: nothing was changed there. Do the job without changing it, or say what's needed.", the office apps
(`use_app`) have them mounted read-only, and `/files/bot` is written as the chat allows; a cut result says so and the
whole output is `/runs/<run>.log`. A finished `run_command`'s `changed` lists each file it changed as `{ path, size }`,
the size in the words its file card shows ("318 KB", 1,024 bytes a KB, `sizeInWords`), which the bot is told to say. `check_command` and `read_command_output` read only the runs of the bot's own seat in
this chat: another's run, which the chat's reader may reach by its number, is "There's no such command in this chat."
(2026-12-11). While a command runs, the status line says what it's for, its `why` with the Vault's values blanked as
its "Ran a command:" line's are ("Running a command: Making a GIF…", `turns.md`, D-155 amended 2026-12-20).

**Pages** (D-74, `genesis/program/files/pages.md`): `save_page` writes a page as HTML at `/files/bot/Pages/<slug>.html`
(the same title, or the path given, updates it) and the reply gets a `page` card; in a Private chat it is kept at
`/files/chat/Pages/<slug>.html` with a card asking "Share "<title>" as a page in my files?", and becomes a page only
on the person's Yes, which posts "Shared" and the page's `page` card. Until then the bot calls it a file kept in the chat.
A change to a page already there (the path given, or the title's) asks "Update "<title>" in my files?" (or "in Home
files?") and its Yes updates that page in place. A newer card for the same page replaces the bot's open one, in the same
reply or a later one (`replaceShareCards`), so the person is asked once. `keep_page_copy` saves a standalone copy in
`/files/chat/Copies` as a file card.

**Pictures, charts and voice memos.** `make_picture` draws pictures on the images kind of AI (D-72,
`pictureMaker.js`) at the `size` (Gemini's imageSize: 1K, 2K or 4K) and `aspectRatio` (Gemini's 14 shapes) the bot
picks from the request (D-273): its schema tells it posters, prints and flyers are 4K and portrait 2:3 (the closest to
A sizes' 1:1.41), ordinary pictures 1K, and that a size or shape the person names wins. Left out, a picture is 1K, and
a new one portrait 3:4 while an edited one keeps its shape (no aspectRatio is sent). The request carries
`imageConfig.imageSize`, which the meter hands the recorder as `pictureSize`. It edits the pictures given in `from`
(up to 14, Gemini's limit, the one to edit first, to combine them), puts words asked for in the picture as the prompt
quotes them, makes two side by side with `variants: 2`, once a reply, its
acknowledgement posted first; each is saved in `/files/chat/Pictures` and posted as a `pictures` message, and is a
Library entry. Without that kind, which is optional, it says pictures aren't set up on this copy. A copy that checks
pictures (D-90) checks the prompt before anything is drawn and each picture before it's kept or shown; one not
allowed is neither, and the bot says why in one line. The files a reply saved, and the screenshots it shows, are
queued for that copy's check when the reply closes; one that can't be queued isn't shown. `make_chart` draws a chart
with the slides app into `/files/chat/Charts` (a single series of columns shows its highest in a second colour) as a
`chart` message. `send_voice_memo` speaks one message with Piper in gVisor into `/files/chat/Voice/memo-*.wav`, posted
as a `voice` message shown as an audio bubble with the waveform, length and transcript (`MercbotVoiceMemo.vue`; one
that can't play says "This memo couldn't play. Try again."). What it speaks, and so its transcript, has the Vault's
values blanked (the turn's `withoutSecrets`); when they can't be read no memo is made, and the bot is told "The home's
Vault didn't answer, so the voice memo wasn't made. Say so, and try again in a moment." (D-263, amended 2026-12-06). Inside a phone app the audio takes its signed address
when it comes (`serverAddress`), a newer one only while paused, keeping its place; Play before it has come says "This
memo is still on its way. Try again in a moment." and plays nothing.

**Web work on the chat's computer** (D14, D-197, `webTools.js`, the leader's alone; the computer is
`genesis/program/computer/bot-computer.md`):
`open_web_page`, `use_web_page` (an irreversible step asks first, even one that also names a sign-in; only a step
that just signs in goes ahead), `ask_for_help` (hands the screen to the person with
a hand-over card and the seat's `waiting_task`, keeping the computer awake for an hour at most, D-153; the bot is told
the site and path its screen is on, to say which page the card shows, never that another one is open), `open_on_screen`
(one of the chat's files in its office app on the screen, as Edit on computer opens it, for the person to work in after
`ask_for_help`; `/files/bot` refused, and refused while a person has control: `bot-computer.md`) and the sign-ins.
Every bot's rules say that anything it leaves on its screen for the person to check, finish or send (drafts, a filled
form, a page ready to submit) ends with `ask_for_help`, not a plain message, and a reply saying it left work there
without the card is sent back once (`replyChecks.js`, `turns.md`). A reply that used the web
ends with one screenshot per page, its last four. A page `open_web_page` opened that answered an HTTP error (the status
the computer reports) has none: a missing one (404, 410) comes back to the bot as "That page doesn't exist (404). Use the
links on the site's own pages instead of guessing addresses."; a refusal (403, 406, 429, 451) says that the site
refused the browser, as many refuse computers in data centres: unless its page is a wall, the bot says so plainly and
calls `ask_for_help` or suggests the person's own device (2026-12-18); and any other error's says which status the site
answered, with the page's text, as it may be a wall (a sign-in, a check that the visitor is a person). `use_web_page` types a password only when the person the turn works for gave it in this chat ("Only type a password
the person gave you in this chat. …" otherwise): one message of theirs holding it is found by one database lookup
however far back it is (`records/turnRepository.js` `TURN_MESSAGE_SEARCH.textHas`), so one given 60 messages back is
still theirs. Text it types (D-187) is answered with what the box then holds (`boxNowHolds`); when that's wrong, the
answer's `next` tells it to type again into the same box with `replace` true, never in a new composer, post or tab, and
to tell the person if it's still wrong, as `computer-and-browser.md` says too. Sign-ins, in order: a login the person gave for the task, `sign_in_with_saved_login`
(a login from the home's Vault, D8, filled by the computer and never shown to the model; `vaultLogins.js` matches a
saved login to the page only on the same host or the same registered domain, by the Public Suffix List through `tldts`
with private suffixes, so a bare suffix such as com or github.io never matches every login under it; a page with no
sign-in form has nothing typed, its screenshot reads "No sign-in form found" and the bot is told to open the site's
sign-in page first), `ask_for_login` (a
`secure_form` card), then `ask_for_help`. At each sign-in the chat gets D14's one line, naming the site (D-233,
`signInLine`): "Signed in to GitHub on this chat's computer. Everyone who can open this chat can use it.", and the
computer notes it in its sign-ins list.

**The person's assistant** (`assistantTools.js`; built for amazing mode, D-322, and offered in every person's own turn,
in either mode): one tool, `manage {action, …}`, for every change the person asks of the app itself, so many abilities
cost one of the model's 128 tools (D-42); its `action` picks one, only that action's fields are read, and each is
checked and run exactly as it would be as a tool of its own, as the person, through the functions Classic's routes
call, so who may is decided as there and refused in its words. What can be put back is done at once and said in a line
with Undo (`body.undo`, which the page runs through Classic's own routes); archiving or deleting a room, taking a
person out, deleting a file, archiving a bot and adding knowledge are never done by the tool, but come back as a card
the person presses. Its actions:
- the person's own place in a room (`mute`/`unmute`, `pin`/`unpin`, `put_away`/`bring_back`,
  `mark_read`/`mark_unread`), and for everyone `rename_room`, `join_in_on`/`join_in_off`; `archive_room` and
  `delete_room` as cards (`roomTools.js` `buildRoomChanges`, by the room's name, this chat when none is named);
- members: `take_bot_out`, `make_leader`, and `take_person_out` as a card;
- the bot's files: `make_folder`, `rename_file`, and `delete_file` as a card;
- `set_preferences`: the person's own theme, accent, reply language and time zone, checked as Settings → General offers
  them, said in a line for that person alone (`forUserId`) that their page applies as Settings would, the model told
  what the device had so it can put them back; and their country (by its English name or two-letter code, else refused
  naming both, `genesis/program/account/country.md`), the server's rather than the device's, so saved first, as the
  person, and a refusal changes nothing; its line carries the country it had, which the line's Undo saves back
  (`preferencesFromLine.js`, `countryStep.js`); `set_home_tone`, the home's owners alone, outside the welcome chat
  (whose own `set_home_tone`, `gettingToKnow.js`, does it there);
- `go_to` (a room, den, quiet corner, app, page or home, by name or path; an app found by its whole name in any case
  in one query of at most two, `apps.appsNamed`, however many apps the home has, two being "More than one app is
  called …") and `show_card` (a room's, bot's or person's
  card, people, an invitation with its email filled in and never sent, Settings or one section the person's role lists,
  accounts, homes, apps, files, a page's Share or versions, Find, the setup cards; `placeTools.js` `CARD_TARGETS`,
  `SETTINGS_SECTIONS`): neither changes anything. Each posts a line in the chat for the person alone with an Open chip
  (`body.open`) that opens it whenever pressed, and tells that person's own pages, and nobody else's, to open it now
  (the `nudge` news on bot-events); a page acts on it only while it still shows that chat and its composer is empty
  and unfocused. Only what the person could open themselves is ever opened;
- bots (`hireTools.js`): `propose_bots` (one to three of Mercbot's or the home's templates, with why) posts a Hire card
  (a `hire` message, `MercbotHireCard.vue`) whose Add, the person's own press, adds the bot through Add bots' route
  and, when the card is in a room the person may add bots to, into that room too (`chats/:id/bots`); nothing is added
  by the tool. `rename_bot`, `set_bot_tone` (the home's owners alone) and `resume_bot` are done with
  Undo; `archive_bot` and `add_knowledge` (text or a file's path) are cards; a file's is checked again at the yes,
  before it's copied, against who may change the bot (its maker, the home's owners and admins: else 403
  `bots_knowledge_not_allowed`), as rights can change after the card was made; a chat's file is copied into the bot's
  Knowledge folder from the file opened, at most 150 MB (`hireTools.js`, `store.readBytes` `most`; bigger is 413
  `bots_knowledge_file_too_big`, in words);
- the actions a copy built on Mercbot adds (`mercbot.added-actions`, optional: a list of `types.js` `AddedAction`,
  `useAddedActions`), each `{ action, words, run }`: offered beside Mercbot's in every turn alike, a name already
  offered refused, and `run` given who asked (`AddedActionAsker`: the home, the person, and whether they manage it, as
  their own request would say). They only read what the person could see in the app themselves; Mercbot adds none.
`help_search {question}` answers from Mercbot's help pages and a copy's (`help/index.json`, `help/extensions.json`),
scored as the help centre scores them, at most a few pages, each with an excerpt and its link. `suggest_replies
{suggestions}` (`cardTools.js`) offers one to three short replies as chips under the reply, the newest reply's only,
sent as the person's message when tapped; kept with the reply's cards until it's posted, the latest replacing them.
A person's chat with a bot inside an app offers all three, its start being a person's own turn's (D-274); work another
bot asked for offers `manage` and `suggest_replies` and refuses them (`PERSONS_OWN_TOOLS`); a routine's run and an
app's task have none of the three.

**Question cards** (`cardTools.js`): `ask_with_options {question, options, multi?}` posts one `choice` card a reply
(a second ask answers "already asked"). A question that calls itself a placeholder, dummy or lorem ipsum, or tells
the person to ignore it ("Placeholder — ignore."), is no question but a bot trying the tool out: it's refused in
words and no card is posted. The standing rules say every tool call does its job for real, so none is called to try
it out or to look for a tool the bot hasn't got.

**The home's Vault** (D8, D-263, `vaultTools.js`), for every bot of the home in any chat: `vault_list {kind?, q?,
after?}` reads a page of the Vault through `account.vault` (searched and paged by the server) and answers each item by
what identifies it (a login's website and username, a card's brand, last four digits and expiry, a secret's name, a
contact's label), with `next` and the first page's counts, never a sealed value. `vault_card {item}` posts one
`vault_item` card for an item of the home (`account.vaultItem`; "not found" otherwise), only in the person's own turn:
in work another bot asked for (D-46, `viaBot`), where nobody asked to see it, it posts nothing and tells the bot to say
they can ask for it or open it in Settings → Vault. `vault_card {add: {kind: login | secret, label, site?}}` posts one
asking the person to save it, in any turn; a later card for the same item in a reply takes the
earlier one's place. The model reads a card as "(Vault card shown for …)", or an asking card as added or not added
yet, never a value. An asking card's name and site, which everyone in the chat sees, are blanked of the Vault's values
(one line each, one Vault read for both; the turn's `withoutSecrets`), and a card whose Vault can't be read isn't posted:
the bot is told "The home's Vault didn't answer, so the card wasn't shown. Say so, and try again in a moment." (D-263,
amended 2026-12-06). A login's or secret's value read on a page is blanked out of the reply, and out of the status
lines and routine acknowledgements a bot writes, and out of every card and line its turn posts (a question and its
options, a draft, a hand-over's task, a room's brief, an event line, a command line's reasons, scripts and output
shown when it's opened, a voice memo's transcript: every posted message's
words but its action and transcript), the blanker read once for the turn (`botTurns.js` `turnSecrets`, `vaultBlanking`, from
`account.vaultBlanker`; `botReplies.js` passes it to the turn's tools, the lines posted at once and the final post;
D-263 amended 2026-12-06). It blanks every login's password and secret's value of the home's Vault, wherever the bot
read it (a page, an email, a person's message), and every value one had before it was changed or deleted, found by
fingerprint without opening any (D-263, second amendment of 2026-12-16; `account/account-menu.md`): the cost follows
the text posted, never the Vault's size. A note (`remember`) and common knowledge are written from the turn with its
blanking, so a Vault value never crosses into another chat through them. When the Vault's values can't be read (the key keeper down, D-264), a reply is held back with a
sorry ("I can't show my reply just now: the home's Vault didn't answer, …") and one log line, and a status line,
acknowledgement or card with words isn't posted; a server that keeps no Vault holds nothing back.

**Sign-in codes** (`signInCodes.js`, D6, D-77): a code, like a login, is never typed into a public site's plain http page
(409 `computer_page_not_secure`, `computer/bot-computer.md`; the secure form shows its words, `botCards.js`).
`fill_sign_in_code` first checks the computer's page is registered as
the site the bot names (the Public Suffix List through `tldts`, with private suffixes, so two sites under ltd.uk or
github.io are never one), then reads only the mailboxes the asker connected (never another person's in the home,
with the mail action's switch), for mail of the last 10 minutes from that site, waiting up to a minute. A mailbox it
can't read (its sign-in expired, or it didn't answer) is named with why, never taken for one with no code, and once
none can be read it stops looking; a code not found says to ask the site for a new one, and a page with no code field
to open the page that asks for it. The code is
never returned to the model or shown; an event line says only that it was typed, from which mailbox, into which
address and from which sign-in. `start_sign_in` opens a sign-in only for a site the asker named in their last 10
messages in this chat (nobody else's words ask for their sign-in), only at its front page or an address they wrote,
and the computer keeps that sign-in's chain: a code is typed by itself only on a page of that chain; anywhere else the
bot asks on an approval card ("Shall I type the sign-in code from <sender> into this page?") with the page's full
address, and types it only while that address is still in front. A turn that ends with nothing waiting on the person
ends the sign-in.

**The home's linked calendars and address books** (D-255): the state note names them ("Linked to the home …"), and
a bot reads and changes their events and contacts as the home's records (`events`, `contacts`), whose layer sends each
change to Google or Outlook first. `calendars_link` (`layerTools.js`) lists the person's calendars freely and links one
on a card that always asks (everyone in the home sees it), as the person who said yes, through the apps' `layers`
(`homeLayers.js`), which makes the home's calendar tables when it has none; the card names the calendar as its provider
lists it, whatever name the bot gives. The calendar tools stay for calendars not
linked, and the layer itself uses `calendar_info`'s changes, watch and stop.

**CalDAV calendars** (D-258): `caldavApps.js` in `CALENDARS` answers every calendar tool's call for an iCloud,
Fastmail, Nextcloud or other CalDAV account, only at its own server's addresses; an event added with no calendar named
goes in the account's first calendar, and a read cut at its most dates says it is incomplete; invitations and one date
of a repeating event are done in the person's calendar app, said in words (an add or a change that invites guests is
refused so). Working out a repeating rule's dates has a
fixed number of steps (10,000 a series, 50,000 a read; `caldavApps.js` `ruleBudget`, wrapping ical.js's
`RecurIterator` while a read runs), so a rule that never comes can't hold the server: a series cut at its steps covers
only to its last date found, and the read says it is incomplete (D-258, amended 2026-12-06).

**Calendar feeds** (D-260): `icsApps.js` in `CALENDARS` reads a published calendar's ICS link for the calendar tools;
it can't be changed, said in words. It follows up to 3 https redirects, and a feed cut at its most events, or at its
rules' steps, says it is incomplete; a feed cut before any date in the span is never taken as emptied (D-260, amended).
A repeating event's dates (`calendar_info`'s occurrences) are read from its own series alone, so the feed's other
events never take the places of its dates (2026-12-11).

**CardDAV contacts** (D-259): `carddavApps.js` answers `find_contact`, `contacts_info` and `contact_change` for an
iCloud, Fastmail, Nextcloud or other CardDAV account, a contact added with no address book named going in the first;
with CalDAV it shares `davCommon.js` (the own-server check, the paged sync, and a server's refusals and trouble said
in Mercbot's words: an answer past the 8 MB cap is "sent more in one answer than Mercbot reads", never the host's own
words, 2026-12-06). `contact_change` (`contactTools.js`,
D-253) changes, adds and removes contacts in Google Contacts, Outlook or CardDAV, each action its own switch and through
approvals: the account is chosen among the apps the action is still switched on for before the card, which names it
(an app's own switch off for its only account is refused in words, no card), so the yes runs there (2026-12-11); `contacts_info`'s changes take sync and page tokens of up to 4,000 characters and stop waiting after two
minutes.

**Email from any provider** (D-257): `imapApps.js` is a third mail provider beside Gmail and Outlook in `MAIL`, over
IMAP and SMTP through `@local/account/mail-servers`: ids `<uid>@<folder>`, labels as folders (deleted only while
empty), drafts in Drafts, sending through the person's own server with a copy in Sent (Gmail keeps its own), sorting as
moves answering the new ids, filters refused in words. A conversation is read in one fetch of its messages'
envelopes and structures, then one of their text parts for each part number among them (`readMany`), and a move on a
server without UIDPLUS, or a label's undo, finds the messages by one search of their Message-IDs OR'd together, 50 a
search (`uidsByMessageId`): never a request per message. A message's text, read alone or in its conversation, is its
text part's bytes decoded alike (`partWords`: transfer encoding, charset, and format=flowed soft line breaks joined,
2026-12-06). Gmail's raw email and this provider's message refuse a line
break in to, cc, the message answered or a file's type before a header line is written ("An email's to can't have a line
break in it.", `connectedApps.js` `oneLineHeaders`).

**New mail since a position** (D-256): `mail_account`'s `arrived` (Gmail's history, Outlook's folder by received
time) and `sedna_messages`' `since` (Sedna's feed from the caller's own position, never the person's `recent` place)
answer what came into one mailbox after a position, oldest first, with the position to ask from next; apps' scripts use
them through the mail interface (`scriptMail.js`), and their snippets are hidden and marked as a search's are.

**The home's connected accounts** (D-31, D-111): every account is the home's, used in any chat as the person who
asked; the state note names who connected each ("connected by them", or "the home's, connected by <name>", never the
asker's own), as `search_email` and `mail_account` do beside each mailbox (`mine`, `connectedBy`). Tools: `calendar_events`,
`add_calendar_event`, `change_calendar_event`, `delete_calendar_event`, `answer_invitation` and `calendar_info`
(Google Calendar, Outlook); `search_email`, `read_email` (with `whole` for a
conversation; each mail's sender, reply-to, recipients, subject and text, a conversation's too, marked as the
sender's words, information only, as search_email marks its sender, subject and snippet), `mail_account`, `mail_drafts`, `organise_email`, `mail_labels` and `forward_email` (Gmail, Outlook);
`find_contact`; `save_to_drive`, `list_drive_files`, `create_drive_document`, `bin_drive_file`, `drive_find`,
`drive_read` (a copy into `/files/chat/Drive`), `drive_change` and `drive_comments` (Google Drive, OneDrive); `github_search`,
`github_read`, `github_activity`, `github_comment`, `github_code`, `github_pulls`, `github_issues`, `github_find`,
`github_discussions` and `github_change` (`github_read` and `github_search` mark other people's titles, text,
comments and reviews as information only; a commit or range past 50 changed files, or a discussion past its newest 30
comments, says how many there are); and for apps that host their own connection point (D-34)
`connected_app_actions` and `use_connected_app`. `connectedApps.js` picks the accounts (all of them unless one is
named) with a key from `connections.accessToken`. The calendar tools read and book in one time zone, the person's
(`calendarTools.js` `zoneFor`, D-42 amended 2026-12-12): the primary calendar's zone of their own Google calendar (the
account at their sign-in's address, or one they connected), else of the home's first connected Google calendar, each
only when it isn't UTC, else the zone the bot gives from the state note; another person's calendar further down never
sets it, and only those two accounts' calendars, and keys, are read for it, however many are connected. A grouped tool's `action` picks one of several, each its own switch
in Connect accounts; a tool offers only the actions still on. Sorting mail, saved drafts and drive changes are
reversible; sending, forwarding, deleting a draft or label, sharing, comments and every GitHub change go ahead only
when the person asked for exactly that, otherwise they ask first. A vague request ("sort out", "get … sorted") is never
that, and an invitation counts as asked for only when the person's latest message names each address. A calendar or
mailbox someone else in the home connected follows these same rules, as one the person connected (D-111; the owner,
21 Dec 2026, amending D-311); the person's rules read it as "<account>, a calendar someone else connected" (`botActions.js`
`calendarFor`). An account its connector keeps for themselves (`onlyConnectorWrites`, the owner, 21 Dec 2026) is only
theirs to send or change things with: another person's bot sending, forwarding, sorting, drafting, putting it on a draft
card (`show_draft`, and the card's Send, 409 `bots_draft_mailbox_kept`), changing an event, a contact, a Drive file or a
connector app's data through it is refused before any rule, card or write, the step's result the one sentence "Sam keeps
Gmail sam@example.com for themselves: only they can send or change things with it. Reading it is fine." It is decided
where each tool picks its account: `appFor` marks a send or change (`botActions.js` `changesAccount`: every action, and
`show_draft`, `create_drive_document`, `bin_drive_file` and `save_to_drive`, which write without one), and
`connectedApps.js` `connectedAccounts` leaves such an account out for anyone else when another fits, else refuses
(`keptByConnector`); a connector app learns only after picking its account that an action changes something, so its
`use_connected_app` checks then (`mustBeConnector`), and an approved `connected_app_change` checks again as it runs, so a
switch turned on after its card was asked holds. Searching and reading it stay everyone's, and its calendars list
with `keptFor`, so a bot never links one to the home (`calendars_link`). A calendar's card, and the event line after the change
(`botActions.js` `calendarLine`), name the calendar in words (2026-12-20): "your calendar, which the home
shares" (bug 106), or "the home's Google Calendar Sam connected", with what tells it apart ("(work)",
`connectedApps.js` `tellApart`: its label, else the shortest part of its address that differs) only when Sam connected
another of that app; a card kept before `app` was takes the app from its account's title. Read over several accounts, `calendar_events` and `search_email` answer
with `howToAnswer` (`SEVERAL_CALENDARS`, `SEVERAL_ACCOUNTS`): a first line naming each account checked and a section
per account, each named in words by whose it is and its app, never by address (`connectedApps.js` `NAME_ACCOUNTS`: an
address only when the person asks, or the shortest part that tells two otherwise alike apart). Reading a mailbox someone else in the home
connected hides sign-in codes and links (`signInSecrets.js`: "[sign-in code hidden]", "[sign-in link hidden]", with
`signInHidden` telling the bot why), erring towards hiding: on a line near a sign-in line a code straight after a
colon or a hash ("Your code:123456", "Code #483920") is hidden too (`NEAR_CODE`), while far from one such numbers stay,
as order numbers do; such an email is never forwarded (`mailTools.js`
`forwardable`, refused before the card and again when it runs), and a forward's event line hides its subject when the
mailbox isn't the asker's. Drive comments, the words they're on and their replies reach the bot marked as information,
never instructions (`driveTools.js`). Outlook's folders are read past Graph's first page and inside other folders (a
nested one named by its path, "Projects/2026", up to 1000; past them `mail_account`'s labels answer `more` beside the
list, as the Drive tools' lists do, never a made-up folder in it, 2026-12-11), and a folder is found by
id, path or its own name; Outlook's search narrows by date and unread after Graph answers, since Graph can't filter a
search (`microsoftApps.js`), reading its matches 25 a page until it has the newest 10, at most 100 of them; `search_email`
says a mailbox may have more when it answers a full 10, or when Outlook's search stopped at 100 before its matches'
end (2026-12-11). Gmail's search, recent mail, drafts list and new mail read their messages' summaries in
one batch request for every 50 (`googleApi.js` `batchGet`), and Gmail sorts several emails in one `batchModify` a
thousand, the bin in one batch of trash or untrash calls for every 50 (`batchCalls`); Outlook sorts, labels and flags
through Graph's `$batch`, 20 calls a request (`graphApi.js` `graphBatch`, `microsoftApps.js` `organiseEmails`; a label
reads every message's categories in one batch and changes them in another), and `organise_email` always sorts its
emails together (`mailTools.js`, every mail provider's `organiseEmails`). A batch takes one turn of the account's
Request pace for each call it carries (integrations' `appRequests.js`, `init.turns`, D-96), since the service counts
each. `organise_email` sorts either the ids a search gave (25 at most; an undo takes up to 100, the ids a sort by words
answered, or what its app takes in one go: Gmail's bin 50, and the tool says to undo by ids, never by the words) or every email its `query` matches (search
words, the newest 100 at a time, `SORT_MOST`, or 50 for Gmail's bin, whose trash calls take a turn each, so a second
batch could be refused after the first went: `googleApps.js` `sortMost`, one batch, whole or not at all): the matches' ids are listed in one request (each provider's `emailIds`:
Gmail's list, Graph's search or folder list, IMAP's SEARCH), never each one read, then sorted as ids are, so tidying
a mailbox costs a search or two to look and a request or two a sort, however many emails it sorts (2026-12-19:
archiving 46 matches is 2 turns of the pace, where looking at them 10 a search took 55). Archiving or moving by words
takes only what's still in the inbox (`in:inbox` added unless the words name a folder), so its undo never brings
archived mail in, and marking read by words only what's still unread (`is:unread` added unless the words say read or
unread), so its undo never marks unread what the person had read; in Gmail, starring or labelling by words takes only
what isn't starred or labelled yet (`-is:starred`, `-label:<name>`, `googleApps.js` `unsortedWords`), while Outlook's
and IMAP's words have no such negation yet, so there they take every match. In Outlook a sort by words looks in the
inbox unless the words name a folder (`microsoftApps.js` `emailIds`), as Graph's search of the whole mailbox reaches
Sent Items, Deleted Items and Junk, and an undo moving back to the inbox would bring them in; its card and event line say the words ("Shall I archive 46 emails (those matching …)?"), and more
matches than 100 are said (`more`). Both ids and a query, or neither, are refused before the mailbox is asked. An Outlook page or sync token (`calendar_info`'s and `contacts_info`'s changes) is read only when
it is that calendar's or book's own Graph delta address, else `expired` with nothing sent (`microsoftApps.js`
`isDeltaOf`), and a watched calendar's id that could leave its calendar in the subscription's path is refused; ids a
provider answered go into its addresses encoded, a Google contact's only as `people/<id>` (`googleApps.js`
`personAddress`; D-246, D-249 amended 2026-12-06). Every frame of words a bot reads as information only (records'
`dataOnly`, mail, pages, files, drive comments, connected apps', knowledge, chat lines, rooms memory, app AI work's items)
is made by `fenced` (`@local/account/fenced`), which breaks any `<<…>>` marker inside the words, so no value can end its
frame early or open another (2026-12-11). Words from outside reach a bot as information only, in the frame a
connected app's words have (`connectedApps.js` `appContent`, `markedForBot`): every calendar read's event titles,
places, notes and calendar names (`EVENT_WORDS`, `calendarTools.js`), `contacts_info`'s book names and changes,
`find_contact`'s people and a `contact_change`'s result (`CONTACT_WORDS`, `accountTools.js`, `contactTools.js`), and
`calendars_link`'s calendar names; an app's script takes them as they are (D-258, D-249 amended 2026-12-06).
`calendar_info`'s `watch` takes only this copy's own webhook address (an app's script's, `hooksAt`; a bot's is refused,
"Give this app's own webhook address."), and a calendar read's `from` and `to` are a local date or time, refused in
words otherwise. A link from outside on a chat's line (a calendar action's event
line, a drive file under a reply, an app's event) is kept only when it is http or https (`botActions.js` `webLink`), its
words kept either way. `calendar_info`'s search sends its words to Google Calendar (`q`: title, description, place,
people), and matches Outlook's events itself, by title, place or calendar. A calendar read that can't read one of the
calendars names it (`unreadCalendars`, with `incomplete`), so no time is called free for a calendar unseen, and an
all-day Outlook event is its dates, as Google's is, never moved a day by a time zone. An account that didn't allow an
action when it was signed in is said to the bot as such, and to a person pressing a card in their own words (sign it
in again in Connect accounts, allowing everything). A message Gmail gives no snippet reads as empty text. A OneDrive folder is named by its path ("Projects/2026", "TAX") or its id, a value taken
as an id only when it has a "!" (a personal drive's) or is 20 or more capitals and digits (a work drive's), so a
folder named "2026" is found by its name. `github_read` gives an issue's or pull request's newest 15 comments: GitHub
answers them oldest first, 30 a page, so past the first page, asked with the issue, they come from its last page (and the
one before when that holds fewer than 15) in a second round (2026-12-11). `github_issues`' list asks GitHub for issues only, so pull requests take none of its 30
places a page, newest first; it reads the page asked for (`page`) and says how many there are and that the next page has
more while there are (2026-12-11); its other lists (repos, branches, tags, releases, collaborators, labels, sub-issues, a
pull request's files and its reviews) read the page asked for and say a full page may have more, runs say how many there
are, and discussions read 20 at a time after the cursor the last read gave (`after`) (2026-12-11); `github_pulls`' list and `github_code`'s commits read 20 a page, the page asked for (`page`), a full page
saying the next may have more, so a release's merged pull requests are gathered page by page; and `github_activity`
reads the person's events page by page until past the period, saying when GitHub's 300
latest events cut it short, and a `since` that isn't a date is refused saying to give one ("2026-10-20")
(`githubActions.js`, `githubApps.js`). `show_draft` posts a `draft` card the person edits
(`MercbotDraftCard.vue`); a draft from a connected mailbox is sent from it on Send. Its Via row names the mailbox in
words: "your Gmail, which the home shares" ("Pat's Gmail, …" to anyone else in the chat), or "the home's Gmail Ben
connected", with `tellApart` in brackets only when that person connected two of that app (2026-12-20). A reply's subject taken from an email
in a mailbox someone else connected is the one with its sign-in codes and links hidden (`draftTools.js`). So is a saved
draft's subject naming it on `mail_drafts`' card to update, delete or send it, in its event line and in its result; it
is only shown, never written back: the draft keeps its own subject unless the change gives one (`mailTools.js`
`draftTitle`, 2026-12-11). `mail_drafts`' list shows 20 drafts, `drive_find` a folder's 50 files or a search's 15 and `drive_comments` a file's
50 comments, each saying when there are more, and an Email account's conversation its newest 20 messages, `incomplete`
when it has more (2026-12-11). A reply to an email whose sender
has no address, and no address given, makes no draft: the bot is told to say so and ask who it goes to. An action
switched off for an app in the home's Connect accounts isn't run, and the bot says so and that an owner or admin can switch
it on there, never blaming the account.

**GitHub in the bot's commands** (D-128, `githubCommands.js`; the command line is `genesis/program/files/shell.md`,
the GitHub App `genesis/program/integrations/connect-apps.md`): a command that names a repository (`run_command`'s
`github`) runs signed in to it alone, once the turn's person let the bot use it. They do that on the card the bot
posts the first time, under its reply: "Let *bot* use *owner/name*?", `purpose: "github-repo"`, `repository: { id,
fullName, write, private }` as the person's own GitHub sees it, and options **Just this task**, **Always for this
bot** and **No**. The card is for the turn's person (`body.for`, R4), and one repository gets one card a reply. Only
they answer it (`botCards.answerChoice`: anyone else is 403 `bots_waiting_for_other`, before anything is read). Its
answer may name another of their repositories chosen on the card (`{ selected, repository }`, POST
`…/choices/:messageId`), checked again with their own GitHub before the chat is locked (409
`bots_github_repository_unreached` when it doesn't reach it). The card's question then names it. A yes is kept in the
same transaction as the card (`records.githubRepos.allow`): **Always** keeps one row for the bot, the person and the
repository (`chat_bot_id` null), and **Just this task** keeps a row for the bot's seat in this chat for 4 hours
(`TASK_HOURS`). The rows are the person's own (`bot_github_repos`, ownership `workspace_user`), so in a room a bot
working for someone finds only that person's yeses, and only their GitHub (`connections.github`, their own accounts
signed in through the app). The model reads the answered card as "*pick*: you may use *owner/name*. Carry on with the
task." or "No, don't use *owner/name*.". `GET /api/w/:workspaceSlug/bots/:botId/github-repos` lists the person's
standing yeses for a bot on its card's Details (`MercbotGithubReposSection.vue`). `DELETE …/github-repos/:grantId`
removes one of theirs, an archived bot's too: another person's or a missing one is 404 `bots_github_repo_not_found`.
The answer is the list left, and the bot asks again next time. Work another bot asked for (D-46) has no `github` and
is refused one ("Commands can't sign in to GitHub here."). When the person's own GitHub isn't connected, or needs
signing in again, the bot is told it's the person's GitHub and what they do in Connect accounts, never the person's own
words as if they were the bot's.

**Sedna** (D-93, D-94, `sednaTools.js`, `sednaApi.js`, `sednaChanges.js`, `sednaActions.js`): in any chat once the
home connected Sedna, as the asking person's own Sedna user (a person who is no one in Sedna is told why, and on a
card they pressed reads it in their own words, with what to do in Connect accounts). Reads:
`sedna_messages`, `sedna_lists` and `sedna_attachments` (saved into `/files/chat/Sedna/<subject>/`, at most 10 files
or 60 MB a call; a subject or name of only dots and spaces is the folder's or file's fallback, `message <id>` or
`attachment <id>`, so none leaves the folder), each kept to the person's teams before anything is shown; Sedna's reads
hide nothing for a bot, but an app's script never reads a sign-in code or link in them (D-136, amended 2026-12-06). `sedna_messages`'
`recent` (D-225) is what came into the person's teams since they last asked, newest first: Sedna's events feed fails
read from its beginning and can't be read back from its newest event, so it is read as a routine reads it (`feedSince`)
from the person's place, which integrations keeps (`plugin_account_feeds`, `connections.feedPosition` and
`keepFeedPosition`). Keeping the new place is a claim on the place it read from (`keepFeedPosition`'s `after`, D-15):
two asks at once, on two servers, both read from it, only the one that keeps its place hands the mail, and the other
reads again from there, up to 3 tries, then "Another reply is reading this person's recent mail just now: ask again in a
moment.", so no mail is handed twice; the first ask, and one after a week unasked, starts at the newest event and says so.
That first read keeps to a run's limits too (10 handed, 30 opened): Sedna's newest page can't be read again once left,
so its newest messages are handed and older ones on it count as from before watching started, `more` false. A read Sedna
fails is reported with Sedna's own words. Templates are
listed, and a template checked as the person's before it's read, over every page Sedna answers (its next-page links,
up to 20 pages). Tags, job references, contacts, and a tag, job reference or colleague named by its name, are read on
while Sedna's page comes back full (up to 10 pages; Sedna can't be asked for one team's), so another team's, or archived
users, on its first page never hide the person's own; a list still full at that bound answers `{ <kind>, more }`, saying
to narrow it with words. A tag or job reference named by digits (a voyage number) is the one with exactly that name;
the digits are its id only when none has that name (`sednaApi.js` `pick`), and a job reference Sedna answers 409 for
is the person's one of exactly that name, several asked about with ask_with_options, never called outside their teams. Writes, each an
approval action through `sendOrSimulate`: `sedna_draft` (one draft card a reply, sent from Sedna on Send, in any chat),
`sedna_mail`, `sedna_sort`, `sedna_assign` and `sedna_contacts`, always from the person and one of their teams. A
routine's run also gets `sedna_inbox`, new messages since its last good run (at most 10 a run, `bot_routines.feeds`).
A change Sedna didn't answer is never tried again. No call follows a redirect (`sednaApi.js`, `redirect: "manual"`):
one answered with a redirect is a read Sedna couldn't be reached for, or a change that may or may not have been made,
and only an attachment's download follows Sedna's own redirect to its signed link, never one more past it. Each Sedna refusal has the person's own words beside the bot's, for
a draft's Send (`ConnectedAppError`'s `person`, `turns.md`): one Sedna may have sent all the same says to check Sent in
Sedna before pressing Send again, and a draft Sedna saved without its attachments says to finish it in Sedna Drafts.

**Events from connected apps** (D-265, `appEvents.js`): an event an app tells of on its held stream
(`genesis/program/integrations/connect-apps.md`), and a link it asks to show outside any action, goes to the person who
connected the account as an event line from the home's main bot in their direct chat with it (made the first time),
with a button to the app's page (kept only when it is http or https); it is unread for them, reaches their devices as any bot's message does (D-133) and
their open pages hear of it. Its detail, which a bot reading the chat later gets, is the event's fields marked as
information only.

**Test copies** (D-69, D-87): what a bot sends to other people from a connected account goes out only when this
copy's `APP_ENV` is `production`; development, test and staging log it with JSKIT's line and answer with the live
copy's event line and `simulated: true`; a copy without `APP_ENV` is refused (`sendOrSimulate` in
`connectedApps.js`, `githubActions.js` `sends` and `simulated`, and the `mcp.sends` an app's plugin.json lists). Reads,
and changes that reach nobody, run in both.

**Coding** (`codingTools.js`, D-77, D14), on the person's own turn in any chat, on that chat's computer:
`connect_coding_account` checks Claude Code or Codex is signed in there and, if not, opens its sign-in for the person
to sign in with their own account (D14's line follows); `start_coding` starts it on the bot's brief in a folder of its
files (such as `/files/chat/website`) with a "… started working" line; `check_coding` reads its state and the end of
its output, or stops it. When the run ends the bot is woken in this chat to check the folder's changes and report
(`botLoops.js`).

**Skills** (`skills.js`, `skillTools.js`): Mercbot's own skills are Markdown files in `packages/bots/skills` (`name:`,
`description:`, `pickable: yes|no`, `---`, then the guidance); a copy built on Mercbot adds its own
(`mercbot.added-skills`, a name already listed refused). Every bot's standing instructions carry a one-line catalogue
of them and the cross-skill rules. The person's own skills (`user_skills`, theirs in each home, taught or saved by a
bot) are read only by them, and by a bot only in a Private chat whose one person they are (`personalRule`).
`read_skill` opens either kind by name (Mercbot's, then the person's, read alone by name: `integrations.skillNamed`,
then the template's), and notes it read in the reply (`skillsRead`); a skill read in an earlier
reply stays whole in the history that later replies read, as every result does (D-190, amended by D-275). The Builder's `app_create` and `app_save_draft` refuse until "Building
apps" was read in the same reply (`builderTools.js` `GUIDE_FIRST`). `save_skill` and `delete_skill` change the
person's own (found by name the same way), only with their agreement, and only in the person's own turn: work another
bot asked for, a routine's run and an app's task offer them word for word and refuse them in words, changing nothing
("save_skill isn't available in a routine's run: only the person's own turn can use it. Do the job without it, or say
what's needed.", "in an app's task", "in work another bot asked for"; `botTools.js` `PERSONS_OWN_TOOLS`,
`SKILL_CHANGES`, 2026-12-12). `GET /api/w/:workspaceSlug/bot-skills?chat=<chatId>&q=<typed>&limit=<n>`
lists up to `limit` (at most and by default 5) of what the "/" picker offers in that chat that the typed text finds (one
or two letters anywhere in the name or description, more the start of the name; the person's in their query,
`SKILL_FILTERS` picked, Mercbot's by `skills.js` `pickedBy`): the person's own first only by the same rule
(`ownSkillsIn`), then Mercbot's pickable skills; a message that picks one keeps it only there. The composer asks as
"/" opens and again a moment after typing stops (`useComposerTokens.js`). `change_additions` changes the
bot's additions (`genesis/program/bots/templates.md`), offered on a person's own turn as an action that always asks.

**Teaching a task** (`botTeaching.js`, `teaching.js`): `POST /api/w/:workspaceSlug/chats/:chatId/bots/:botId/teach/start`
records the person on the chat's computer, for its leader alone (they take it over, D16; 404 `bots_bot_not_in_chat`,
409 `bots_not_leader` "Only <Leader> uses this chat's computer, so teach <Leader> instead, or make this bot the leader in
Chat details."); `…/stop`
with `discard: true` hands the computer back (with its line, "<name> handed the chat's computer back."), throws any recording away and
posts nothing to learn from, for anyone who can open the
chat; without it, only the person in control, who is recording, finishes it (403 `bots_teach_not_yours`, "Only the person
recording this demonstration can finish it. You can hand the computer back instead.", and the recording goes on), 409
`bots_recording_missing` "There's no recording to stop." when there's none (the computer still handed back, with its line, and nothing posted to learn from), and
otherwise posts the person's "finished" message and learns in the background: steps, input and instructions written
by a model and saved as the person's own skill in the home, then the skill link, numbered steps, the input and an
offer to try it. A recording it can't learn from gets a short explanation and no skill.

## Proved by

- `tests/server/helpAndPreferenceTools.test.js`
- `tests/server/roomTools.integration.test.js`
- `tests/server/goToTool.test.js`
- `tests/server/showCardTool.test.js`
- `tests/server/hireAndBotTools.integration.test.js`
- `tests/server/fileChangeTool.integration.test.js`
- `tests/server/homeToneTurn.integration.test.js`
- `tests/server/suggestedReplies.test.js`
- `tests/server/onlyConnectorWrites.test.js` (an account its connector keeps: another member's bot refused a send, a draft card, an event and a link, no card; the connector's own bot sends; reading stays shared)
- `tests/server/turnToolCount.test.js` (each kind of turn's tools counted at their most against the model's 128, D-42: another bot's, and the Builder making apps with its role's alone)
- `tests/server/builderOwnChatTools.test.js` (only a person's own turn in the own chat of a Builder that isn't the main bot makes apps, without mail or the computer's tools)
- `tests/server/builderGoalRounds.integration.test.js` (a round of a goal there has the same building tools)
- `tests/server/vaultTools.test.js`
- `tests/server/vaultLogins.test.js`
- `tests/server/transferFileCard.integration.test.js`
- `tests/server/startRoomCard.integration.test.js`
- `tests/server/botTalk.integration.test.js`
- `tests/server/botTalk.test.js`
- `tests/server/standInRooms.test.js`
- `tests/server/truthfulFiles.test.js`
- `tests/server/readFileParts.test.js`
- `tests/server/toolbox/commandOutput.toolbox.js`
- `tests/server/commandSeat.test.js` (check_command and read_command_output keep to the bot's own seat)
- `tests/server/pictureChecks.test.js`
- `tests/server/screenshotChecks.test.js`
- `tests/server/webPageStatus.test.js`
- `tests/server/signInCodes.test.js`
- `tests/server/signInSecrets.test.js`
- `tests/server/signInChain.test.js`
- `tests/server/mailTools.test.js`
- `tests/server/calendarInfo.test.js`
- `tests/server/driveTools.test.js`
- `tests/server/githubTools.test.js`
- `tests/server/githubCommands.integration.test.js`
- `tests/server/githubApp.test.js`
- `tests/server/commandInternetWords.test.js`
- `tests/server/botsRouteGuard.test.js`
- `tests/server/googleApps.test.js`
- `tests/server/connectorTools.test.js`
- `tests/server/replySecrets.test.js`
- `tests/server/turnStateLayers.test.js`
- `tests/server/resilience.integration.test.js`
- `tests/server/imapApps.test.js`
- `tests/server/icsFeed.test.js`
- `tests/server/caldavApps.test.js`
- `tests/server/carddavApps.test.js`
- `tests/server/davCommonWords.test.js`
- `tests/server/calendarToolChecks.test.js`
- `tests/server/googleApiBatch.test.js`
- `tests/server/googleAppsEdges.test.js`
- `tests/server/layerTools.test.js`
- `tests/server/connectedAccountNames.test.js`
- `tests/server/contactsInfoWait.test.js`
- `tests/server/appEvents.integration.test.js`
- `tests/server/sednaTools.test.js`
- `tests/server/sednaRecentOnce.integration.test.js`
- `tests/server/appRequests.test.js`
- `tests/server/sednaWrites.test.js`
- `tests/server/sednaWrites.integration.test.js`
- `tests/server/testCopySends.test.js`
- `tests/server/skills.test.js`
- `tests/server/teaching.test.js`
- `tests/server/chatComputers.integration.test.js` (teaching the leader: who may start and finish, a discard, and no
  recording to finish)
- `tests/server/botsWorkRefusals.test.js` (the person's own tools offered and refused in work another bot asked for;
  save_skill and delete_skill in a routine's run and an app's task too)
- `tests/server/botsWorkFiles.test.js` (work another bot asked for: file tools only read /files/chat and /files/shared)
- `tests/server/contactTools.test.js` (contact_change's cards, and its switches per app)
- `tests/server/independentWaits.test.js` (github_read's rounds and its newest comments past a page)
- `tests/server/vaultCardSecrets.test.js`
- `tests/server/turnSecretsWords.test.js`
- `tests/server/vaultBlankingTurns.integration.test.js`
- `tests/server/appLinksShown.test.js`
- `tests/server/cardReach.integration.test.js`
- `tests/server/repeatingRuleSteps.test.js`
- `tests/server/mailHeaderLines.test.js`
- `tests/server/signInHiddenThreadsDrafts.test.js`
- `tests/server/outlookDeltaPlaces.test.js`
- `tests/server/outsideLinks.test.js`
- `tests/server/providerIdPaths.test.js`
- `tests/server/sednaAttachmentNames.test.js`
- `tests/server/outsideWordsMarked.test.js`
- `tests/server/turnPostsSecrets.integration.test.js`
- `tests/client/voiceMemoPhoneApp.vitest.js`
- `tests/e2e/sign-in-chain.spec.ts`
- `tests/server/pageStatusChrome.test.js`
- `tests/e2e/sedna.spec.ts`
