# Routines

A bot does something on a schedule in a chat (D-15, D-112, R4): a routine belongs to one bot in one chat and runs as
the person who made it. This boundary owns making and changing routines from chat, the routine runner every server
runs, how people list, pause, resume and delete them, and the home's list of every recurring task with what each costs
(D-132).

## Sources

- Main: `packages/bots/src/server/chatRoutines.js`
- `packages/bots/src/server/routineTools.js`
- `packages/bots/src/server/routineSchedule.js`
- `packages/bots/src/server/routineRunner.js`
- `packages/bots/src/server/recurringTasks.js`
- `packages/bots/src/server/runLease.js`
- `packages/bots/src/server/backgroundRuns.js`
- `packages/bots/src/server/botActions.js`
- `packages/bots/src/server/botReplies.js`
- `packages/bots/src/server/workPause.js`
- `packages/bots/src/server/registerRoutes.js`
- `packages/bots/src/server/records/workRepository.js`
- `migrations/20261122120000_chats_core.cjs`
- `migrations/20261119180000_routine_feeds.cjs`
- `migrations/20261127120000_usage_tasks_daily.cjs`
- `migrations/20261128120000_usage_tasks_daily_checks.cjs`
- `src/components/mercbot/useBotRecurringTasks.js`
- `src/components/mercbot/MercbotRecurringTaskRow.vue`
- `src/components/mercbot/recurringTaskActions.js`
- `src/components/mercbot/MercbotChatDetails.vue`
- `src/components/mercbot/MercbotMemberCard.vue`
- `src/components/mercbot/MercbotSettingsRecurringTasks.vue`
- `src/components/mercbot/recurringTasksView.js`

## Public contract

**A routine** is a `bot_routines` row of the bot's seat in a chat (`chat_bot_id`), with who made it (`made_by`), a
name, a plain-words schedule, a five-field cron pattern in an IANA time zone, its instructions, whether it's on, its
next run, its failures in a row and, for a one-off (`once`), that it removes itself after running. Only the chat's
leader runs routines there (D-197): only it has the routine tools, and a new leader, or the next one when the leader is
taken out, archived or deleted, takes the others' routines with a line (`chatLeader.js`). Deleting the chat deletes its routines.
When its last bot is taken out or deleted, its routines stay in the chat with no bot (`conversation_id`, set only then:
one of the two always is), paused, with a line; the chat's view counts them (`waitingRoutines`) for the room's warning
("<n> routine(s) here won't run: there's no bot in this chat…"), Chat details lists each as "Waiting for a bot to join",
Resume answers 409 `bots_routine_no_bot`, and the next bot that joins takes them over, still paused, with a line
(`chatLeader.js` `routinesTakenOver`).

**From chat** (`routineTools.js`): the bot creates and changes routines with `create_routine` and `update_routine`,
for itself in this chat, each an approval action (reversible: it asks only when a rule says so), each carrying a short
acknowledgement posted before its "Created routine", "Updated routine", "Started routine" (one set up paused that never ran), "Resumed routine" (one that ran before its pause) or "Paused routine" line,
which names the routine and, while it will run, its schedule in the bot's words ("Created routine ⏱ Weekly chores rota ·
Every Monday around 9:00 (Europe/London)", D-241); the bot then confirms the schedule in plain words with the time zone and the next run as a clock time (a routine
left paused has none: "none: it's paused"). Runs are at most
every 10 minutes ("Routines can run at most every 10 minutes."). A routine's name is the bot's own in the chat, in any
case: `create_routine` refuses a taken one before its card, and its run checks again with the bot's seat locked
(`workRepository.js` `createRoutine`), so two yeses at once make one and the other says "There's already a routine
called "<name>" here, so this one wasn't set up." (no unique index: copies may already hold two of one name).
`update_routine` renaming one to another's name, in any case, is refused the same way under the same lock
(`changeRoutineOf`): "There's already a routine called "<name>" here, so "<old name>" keeps its name."; its own name
in another case is a rename. The
state note lists the bot's routines in this chat.

**Running** (`routineRunner.js`, `backgroundRuns.js`): every server, once listening, claims due routines every 30
seconds with `FOR UPDATE SKIP LOCKED` and moves the next run on before running it, so each run happens on exactly one
server, and runs missed while every server was down collapse into one. The next run is the schedule's first after both
now and the run just claimed (due by the database's clock), so a server whose own clock is behind never sets the
claimed run as the next one and runs it twice (D-15). A run is a bot reply in the routine's seat, as
its maker, to a scheduler prompt; it reads the routine's instructions and its own last 3 runs, not the chat or its
summary (D-57), nor its bot's hand-off thread from the chat, which only a turn on the chat's history carries (D-291,
amended 2026-12-12). It posts an ordinary message (marking the chat unread), nothing when the bot calls `nothing_new`, or a
short failure message. A claimed run holds its routine with a run id and a 90-second lease its server renews every 20
seconds (`runLease.js`) and saves its steps; when nothing is due, the loop takes over a run whose lease lapsed under a
new run id and carries it on from its saved steps, so the stopped server's result is never posted, and one tried three
times is given up as failed. A run that fails outside its chat's turn is logged with the routine and why, and its
lease runs out for another run to try it again. The lease is an AbortSignal handed to the agent loop, so two servers never work on one
run at once. A server that stops hands its runs over at once (they stop at their next step and their lease ends) and
publishes `routines`, on which every other server's loop claims them straight away. Where its runs read an app's events feed up to (`feeds`, D-94: Sedna's, by account) is written only when a
run ends well. The fifth failed run in a row pauses the routine with a "Paused routine" line saying how to resume it;
a run that works, a resume, or a run whose work was refused (D-73) sets the count back to 0. Its maker's Stop on the
working line (D-172, `genesis/program/bots/turns.md`'s agent loop) marks the run (`run_stop_asked_at`), which the server
holding it reads at its next heartbeat, at once on the server the Stop reaches: the run ends there, unfailed, with a
"Stopped" line and nothing it would have posted, and the routine runs again at its next time. A one-off is deleted after
its run with a "Routine finished and removed" line; one whose run failed, with a "Routine removed" line, its bot
saying it won't run again and to ask for it again. In a paused home the bot starts nothing new and says why once; a
one-off that comes due then stays, and runs once the home is resumed.

**Who it runs as** (R4): only its maker. One whose maker can no longer open its chat (they left it, or the home) or
whose account is gone pauses with a "Routine paused" line saying why; one whose seat, chat or bot is gone or archived
ends unrun. Archiving the bot, or a Public chat it's in, pauses its routines there first with a "Paused while
archived" line, and unarchiving leaves them paused, to be resumed by their maker. When someone leaves the home, the routines and
watches they made are paused first with a "Paused: its maker left" line (`workPause.js`).

**Routes** (under `/api/w/:workspaceSlug`; `chatRoutines.js`):
- `GET …/chats/:chatId/routines`: the routines of every bot in the chat, for anyone who can open it (404 otherwise);
  with `?bot=<botId>`, that bot's routines there alone, as its card in the chat shows them.
- `GET …/bots/:botId/routines`: a bot's routines in the chats the person can open, and no others (R11).
- Each routine is shown as `{ id, name, schedule, enabled, once, failures, nextRunAt, lastRunAt, botId, chatId, chatTitle,
  madeBy, waitingForBot, canResume }`, naming its
  bot and chat (a direct chat by its person, "you" or their name): three reads for any number of chats.
- `PATCH …/routines/:routineId {enabled}` (400 `bots_routine_enabled` without a boolean): anyone who can open its
  chat pauses it; only the person it runs as resumes it (403 `bots_routine_resume_forbidden` "Only the person who made
  this routine can resume it: it runs as them."), never while its bot (409 `bots_bot_archived`) or chat (409
  `bots_chat_archived`) is archived. Resuming clears its failures in a row and counts its next run from now.
- `DELETE …/routines/:routineId`: by the person it runs as, or the home's owners and admins, who can open its chat; anyone
  else there is refused 403 `bots_routine_delete_forbidden` ("Only the person who made this routine, or an owner or admin
  of the home, can delete it. You can pause it.": a delete can't be undone). A routine the person can't reach answers 404
  `bots_routine_not_found`.

**On the page** (D-323): every place a recurring task shows uses one row, `MercbotRecurringTaskRow.vue`, and one set of
actions, `recurringTaskActions.js` (`switchTask`, `deleteTask`, `menuOf`, and the words): its name, when in words, its
state (running, Paused, or needs attention with why, "Waiting for a bot to join" included), optionally its bot or its
chat, a switch named "Pause “<name>”" or "Resume “<name>”" (anyone pauses; only its maker resumes, the switch then
disabled with "Only the person who set it up can resume it."; for a job, "Only the home's owners and admins can switch
an app's jobs."; one press at a time, a second waiting for the answer), and a ⋯ or right-click menu (`MercbotMenu`):
Pause or Resume, Open chat or Open app, Edit for the maker's routines, Delete, each only when `can` allows (a job has
no Delete; a routine's Delete is its maker's and the home's owners' and admins', `can.delete` in Settings and
`canDelete` on a chat's or a bot's routines, which `routineTask` maps). Delete asks one question everywhere, "Delete “<name>”?" with "It stops for good. This can't be undone."; a
pause says "Paused “<name>”" with Undo for whoever may resume it (D-237), a delete "Deleted “<name>”". Cost shows only
where the parent passes it (Settings). Chat details → **Recurring tasks** lists the chat's routines this way, with
their bot (`routinesIn`, mapped by `routineTask`), and under them "See all, with what they cost →", which opens
Settings → Recurring tasks filtered to the chat; with none, "No recurring tasks run in this chat. Ask <leader> to do
something on a schedule: it runs this chat's routines." (without a leader, "A bot that joins it can run some."). A
bot's card shows its routines (each naming its chat) and its watches (`useBotRecurringTasks.js` `watchTask`) together
under **Recurring tasks**, with "All of <Bot>'s recurring tasks, with what they cost →" whenever it has any. While they
load the lists show placeholders in their shape, and a read that failed says so ("Recurring tasks didn't load.") with
Try again; only the chat or bot opened last shows its answer. A deleted task leaves the other open places on their next
read. Search finds, among the routines in the chats the person
can open, up to 20 whose name has the typed letters in order (`genesis/program/bots/chats.md`).

**Recurring tasks** (D-132; `recurringTasks.js`, `GET …/recurring-tasks`): every routine and watch in the chats the
person can open, and every app's job (`kind: "job"`), each `{ kind, id, name, detail?, bot, where, schedule, nextRunAt,
lastRunAt, state, why, madeByYou, cost, can }`: `where` is its chat (`chatId`, `chatTitle`) or app (`appSlug`,
`appName`); `schedule` is in words (a routine's own; "When Deals records are added" for a watch; "Every day at 02:00
(Europe/Rome)" or "When Weigh-ins records change" for a job, named from its key, its summary as `detail`); `state` is
`running`, `paused` or `failing` (a routine paused by 5 failed runs in a row, a watch by firing more than 30 times in an hour (D-134),
a job whose last run failed), with `why` in words: also a routine waiting in a chat with no bot ("Waiting for a bot to
join <chat>: add one there and it takes this over"), and a watch Mercbot paused for a reason of its own (its table
removed or made private, its bot or chat archived, its maker gone; `watches.js`, `genesis/program/apps/automation.md`). `cost` is the last 30 days' `{ nano, runs }`, with `unknownCalls` when some of its calls' cost is unknown (D-272), from the account's task
totals (`meter.taskCosts`, below), `{ nano: 0, runs: 0 }` when nothing is counted and null when the person can't see it:
owners and admins see every task's (`costScope: "home"`), a member only those that run as them (`"own"`). Apps' jobs
run without AI. `can` says which of the existing routes the person may use: a routine's and a watch's switch (pause:
anyone who can open its chat; resume: its maker) and delete (a routine's: its maker, owners and admins); edit (a routine's maker, neither its chat nor its bot archived, as Chat details' Edit, through its chat); a job's switch,
owners and admins only. Owners and admins also get `others: { count, costNano }` (and `unknownCalls` when there are some), the routines and watches in chats
they can't open, unnamed (read with the bots' system context), and everyone `notListedNano` and `notListedUnknownCalls`, what tasks since deleted
(and, for a member, theirs in chats they've left) cost; the screen shows each, and the total, as "$X + unknown" or "Unknown" where calls' cost is unknown. Its reads are the same number however many tasks, apart from the costs, read a page of 100 tasks' totals at a
time; it reads only the columns it shows (never a running routine's saved steps), apps' jobs alone of their scripts
(`scripts.overview({ kind: "job" })`), and, for the unseen count, only ids (`routineIdsOfHome`, `watches.idsOfHome`).

**What a task costs** (D-132; `packages/account`): a routine's run and a watch's run are tracked with their task
(`meter.track({ …, task: { kind, id } })`), which work started inside carries on. Each AI call and command's
computation made for a task adds its calls and cost to `usage_tasks_daily` (home, UTC day, task, the person it runs as),
and each run adds one once its bot works: when the run's first AI call goes out (`meter.track`'s `onWork`,
`backgroundRuns.js`), once, by the server that started it (`meter.countTaskRun`, never again for a run taken over). The
same moment sets the task's last run (a routine's `last_run_at`; a watch's with its runs in the hour, `watches.ran`). A
run in a paused home, or whose work is refused at its first call, only says why (D-73) and is none of these; a
computer's day is never a task's. A copy that records work its own way (`mercbot.usage-recorder`) adds its own columns
there and answers `spending.tasks`. Rows are kept 13 months, then deleted by the usage upkeep. Costs count from this
release; earlier runs show none.

**Settings → Recurring tasks** (`MercbotSettingsRecurringTasks.vue`): a top line ("3 running · 1 paused · 1 needs
attention" and the last 30 days' cost the person sees), filter chips (All, Routines, Watches, App jobs, Paused, Needs
attention; each shown when it has tasks), By bot or By cost, the tasks grouped under each bot's face (apps' jobs last),
each the shared row above, with its kind, where (a link that opens its chat or app) and cost; then the unseen and no-longer-listed
lines and how costs are counted. Reads may overlap (the page opening, a change, the home's news): only the latest
one's answer shows. With none: "No recurring tasks yet" and an example to ask for. A bot's card links to it
under its recurring tasks, opening it at that bot ("Only Scout", closable); `?settings=recurring-tasks&bot=<id>` does the
same. A chat's details link to it filtered to that chat ("Only <chat>", closable), as
`?settings=recurring-tasks&taskChat=<id>` does (`chat` already names the open chat; D-323); both are read once and left
out of the address, and both narrow the list the person already has, never a new read.

## Proved by

- `tests/server/chatRoutines.integration.test.js`
- `tests/server/routineRuns.integration.test.js`
- `tests/server/workStops.integration.test.js`
- `tests/server/routineHistory.integration.test.js`
- `tests/server/routineSchedule.test.js`
- `tests/server/runLease.test.js`
- `tests/server/backgroundPerson.integration.test.js`
- `tests/server/archiveChats.integration.test.js`
- `tests/server/recurringTasks.integration.test.js`
- `tests/server/usage.integration.test.js`
- `tests/client/recurringTasks.vitest.js`
- `tests/client/recurringTaskRow.vitest.js`
- `tests/client/recurringTasksByChat.vitest.js`
- `tests/client/chatDetailsRecurringTasks.vitest.js`
- `tests/client/memberCardRecurringTasks.vitest.js`
