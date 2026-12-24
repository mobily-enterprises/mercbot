# Account menu services

Records what every AI call, computer's time and command uses for its home, person and bot, with what each AI call cost
at its provider, reports the spending, answers who runs this copy, and keeps the Vault (D-16, D-17, D-56, D-73,
D-76, docs/architecture.md §3.8).

## Sources

- Main: `packages/account/src/server/AccountFeature.js`
- `packages/account/src/server/meter.js`
- `packages/account/src/server/usage.js`
- `packages/account/src/server/cost.js`
- `packages/account/src/server/jobs.js`
- `packages/account/src/server/spending.js`
- `packages/account/src/server/reports.js`
- `packages/account/src/server/retention.js`
- `packages/account/src/server/tableResources.js`
- `packages/computer/src/server/computerTime.js`
- `packages/account/src/server/accountService.js`
- `packages/account/src/server/registerRoutes.js`
- `packages/account/src/server/mediaCheck.js`
- `packages/account/src/server/publishCheck.js`
- `packages/account/src/server/workCheck.js`
- `packages/account/src/server/streamPlaces.js`
- `packages/account/src/server/vaultEntry.js`
- `packages/account/src/server/vaultPhoto.js`
- `packages/account/src/shared/vault.js`
- `packages/account/src/server/accountError.js`
- `packages/account/src/server/types.js`
- `packages/account/src/server/providers/index.js`
- `packages/account/src/server/providers/together.js`
- `packages/account/src/server/providers/deepinfra.js`
- `packages/account/src/server/providers/gemini.js`
- `packages/account/src/server/providers/pictureLimit.js`
- `packages/account/src/server/warmUpLedger.js`
- `packages/bots/src/server/model.js`
- `packages/account/src/server/vaultCrypto.js`
- `packages/account/src/server/vaultKeys.js`
- `packages/account/src/server/localKeeper.js`
- `packages/account/src/server/openBaoKeeper.js`
- `packages/account/src/server/sealedValues.js`
- `packages/account/src/server/sealedColumns.js`
- `packages/account/src/server/sealedUpkeep.js`
- `packages/account/src/server/publicAddress.js`
- `packages/account/package.json`
- `migrations/20261113120000_baseline.cjs`
- `migrations/20261231120000_vault_items_secret_kind.cjs`
- `migrations/20261231120100_vault_items_secret_kind_validated.cjs`
- `migrations/20261231130000_vault_home_keys.cjs`
- `migrations/20261231140000_vault_items_sealed_before_index.cjs`
- `migrations/20270106120100_vault_items_home_kind_index.cjs`
- `migrations/20270110140100_vault_items_home_id_index.cjs`
- `migrations/20270114120000_usage_unknown_cost.cjs`
- `migrations/20270115120000_usage_events_shared_start.cjs`
- `migrations/20270116120000_usage_events_chat_turn.cjs`
- `migrations/20270117120000_usage_events_start_key.cjs`
- `migrations/20270120120000_bot_requests_turn.cjs`
- `migrations/20270202120000_vault_given_items.cjs`
- `migrations/20270203120000_vault_fingerprints.cjs`
- `migrations/20270203120100_vault_items_unfingerprinted_index.cjs`
- `migrations/20270203120200_drop_vault_given_items.cjs`
- `packages/account/src/server/vaultFingerprints.js`
- `tools/previewAi.mjs`
- `packages/account/src/server/keys.js`
- `packages/account/src/server/serverRole.js`
- `src/components/mercbot/spendingView.js`
- `src/components/mercbot/MercbotSpendingReport.vue`
- `src/components/mercbot/MercbotSpendingChart.vue`
- `src/components/mercbot/useShellDialogs.js`
- `src/components/mercbot/accountApi.js`
- `src/components/mercbot/MercbotAccountMenu.vue`
- `src/components/mercbot/MercbotSpendingBox.vue`
- `src/components/mercbot/MercbotInlineSubmenu.vue`
- `src/components/mercbot/MercbotAboutDialog.vue`
- `src/components/help/HelpCentre.vue`
- `src/components/help/helpGroups.js`
- `src/components/account/settings/AccountSettingsUsageSection.vue`
- `src/components/mercbot/MercbotSettingsDialog.vue`
- `src/components/mercbot/settingsSections.js`
- `src/components/mercbot/extensions.js`
- `src/components/mercbot/MercbotSettingsGeneral.vue`
- `src/components/mercbot/MercbotHomeName.vue`
- `src/components/mercbot/MercbotSettingsPermissions.vue`
- `src/components/mercbot/MercbotSettingsComputer.vue`
- `src/components/mercbot/MercbotSettingsVault.vue`
- `src/components/mercbot/vaultList.js`
- `src/components/mercbot/MercbotSettingsTemplates.vue`
- `src/components/mercbot/MercbotSettingsMainBot.vue`
- `src/components/mercbot/MercbotSettingsCommonKnowledge.vue`
- `src/components/mercbot/MercbotVaultItemDialog.vue`
- `src/components/mercbot/MercbotVaultShown.vue`
- `src/components/mercbot/vaultReveal.js`
- `src/components/mercbot/vaultSave.js`
- `src/components/mercbot/MercbotVaultImport.vue`
- `src/components/mercbot/vaultImport.js`
- `src/components/mercbot/MercbotVaultPhoto.vue`
- `src/components/mercbot/vaultPhoto.js`
- `src/components/mercbot/MercbotSettingsUsage.vue`
- `src/components/mercbot/MercbotSettingsAbout.vue`
- `src/components/mercbot/MercbotSettingsSelect.vue`
- `src/components/mercbot/MercbotSwitch.vue`
- `src/pages/help/index.vue`
- `src/pages/help/[slug].vue`

## Public contract

What Mercbot's own outside requests may reach: `@local/account/public-address` gives `isPrivateAddress`,
`publicLookup`, a DNS lookup for node's requests that refuses a name leading to a private address, so the
address actually connected to is the one checked, and `publicFetch`, a fetch through both that never follows a
redirect itself. It refuses what the bots' commands' gateway refuses (files, D-126): the private, reserved and
documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 100::/64, 2001:db8::/32 among them; ::/96, the
IPv4-compatible addresses, and 2002::/16, 6to4, since each carries an IPv4 address, D-126 amended 2026-12-06) and this
machine's own addresses. A refusal's error has the code `PRIVATE_ADDRESS`. Scripts' web calls (apps), pages' copied files,
the general connector's requests to apps (integrations, through `publicFetch`) and the storage and read-back of a
website set up by someone who doesn't run the copy (websites) use them.

Checking pictures and videos (D-90): `@local/account/media-check` gives `sniffMedia(bytes)` (what a file is by its first
bytes: `{ kind: "image" | "video", mime }` or null; `SNIFF_BYTES` of them say it), `createMediaGuard(mediaCheck)` (`{ on,
check, checkText }`: without a checker everything is allowed; with one, only pictures and videos are passed to it, with
their sniffed type, ids as strings and a JSON copy of the files `place` they're kept in (an upload's or a saved file's,
otherwise null), and a throw or an answer without a verdict counts as `unavailable`, logged in one line without the
file) and `mediaRefusal(answer)` (422 `media_blocked` "This file can't be used." or 503
`media_check_unavailable` "This file can't be checked right now. Try again in a few minutes.", in the checker's own
`notice` when it gave one). The account feature reads `mercbot.media-check` (`MediaCheck` in `types.js`) for the
Vault's photos, and the files feature for the rest (`files/files.md`).

Refusing what a home publishes beyond itself (D-267): `@local/account/publish-check` gives `PublishCheck`, the type of
the optional `mercbot.publish-check` a copy built on Mercbot may provide (`mayPublish({ kind, workspaceId, subjectId,
path, userId })`, `kind` one of `PUBLISH_KINDS`: `webhook`, `layer-notice`, `publish`), and `publishGate(check)`, how
the apps and websites features ask it: `{ ok: true }` with no check; else the check's answer, anything but `ok: true`
a refusal `{ ok: false, message }` with its sentence trimmed, or null; what it is given is frozen, ids as strings, and
a throw is the caller's. The refusals are the apps' (`apps/scripts.md`, `apps/layers.md`) and the websites'
(`websites/websites.md`).

Refusing the work a home's apps start by themselves (D-338, amended 2026-12-23): `@local/account/work-check` gives
`WorkCheck`, the type of the optional `mercbot.work-check` a copy built on Mercbot may provide (`mayWork({ kind,
workspaceId, subjectId, userId })`, `kind` one of `WORK_KINDS`: `job`, an app's due job, its script's id and the person
it runs as; `reminder`, a date field's due reminder, its id and no person; `layer-sync`, a linked calendar's or address
book's turn, its record id and the person who linked it), and `workGate(check)`, how the apps feature asks it: `{ ok:
true }` with no check; else anything but `ok: true` is a refusal `{ ok: false, message }`, its sentence trimmed, or
null, which only a job's run keeps; what it is given is frozen, ids as strings, a missing person null; a kind it doesn't
know throws, and so does the check, as the caller's own failure. It is asked before the work, so refused work does
nothing (`apps/scripts.md`, `apps/data.md`, `apps/layers.md`); Mercbot has none, and everything runs.

Live streams one person keeps open (D-15): `@local/account/stream-places` gives `streamPlaces(most)`, a server's own
count of open server-sent streams by whose they are (`"<home>:<person>"`): asked for a place, it answers a release, or
null when they have `most` open already; the release gives the place back once, however often it's called. The apps'
`apps-events` (`apps/views.md`), the bots' `bot-events` and the computer's stream each keep 8 a person in a home on a
server (429 `apps_events_too_many`, `bots_events_too_many`, `computer_streams_too_many`).

Metering (D-56, D-73): work done for someone runs inside `track({ userId, botId, workspaceId })` from
`@local/account/meter`. Bots routes, routine runs and computer work forwarded to another server run inside it. Which AI
path its calls are on (D-73, amended 7 Dec 2026) is named there too, once: `chatId`, `chatKind` (`direct`, `room` or
`app`, `CHAT_KINDS`) and `appId` for an app's chat, a chat as a whole (naming another chat in nested work sets all
three), and `turnId`, the id of the person's message whose turn it is (work no message of its own starts still names
the turn that caused it, 7 Dec 2026: a request between bots and the asker hearing back, the turn that asked it, kept
on its `bot_requests.turn_id`; a chat's summary, the reply's turn that summarised first, else the chat's newest
person's message; a routine's run, a turn of its own, `backgroundRuns.js routineTurn`, 2^52 plus the first 48 bits of
its run id); every call made inside the work, nested work included, carries them, `null` takes one away, and `track` refuses a value it doesn't know (TypeError) before the work
runs. `purpose` (up to 20 of a-z, 0-9, `_`, `-`) names what calls on the work's own model are for; a call on another
path (browser steps, pictures, a warm-up) keeps the purpose its client gives. The recorder's `open` gets them, and each
AI call's `usage_events` row keeps `chat_id`, `chat_kind`, `app_id` and `turn_id` (`pathOf` in `usage.js`: none of a
chat it can't name whole; `ck_usage_events_chat_kind` and `ck_usage_events_chat` in the database), null for none, and
`start_key`, the `prompt_cache_key` the call went out with (the shared start's, a fixed start's, or null: `startKeyOf`;
D-73 amended, D-274 noted, 7 Dec 2026), so a cold call under the start's key is told from a different start. Every AI
request (bot replies, rules, status lines, compaction, scripts, Stagehand, pictures and the Vault's photos) goes through
`aiFetch(env, work)` (`@local/account/model`), whose `createMeteredFetch(env, provider, { kind, purpose }, send)` records it
as the kind of AI its work runs on, once, around the provider layer's own sending (`send`): the meter's recorder opens the call before it goes out (with its size, `requestChars`: the body's characters, each
image it sends inline (Gemini's `inlineData`) at a resolution it names (`mediaResolution`) counted as the tokens Gemini
bills it as at most, four characters a token, in place of its base64, which a big photo has millions of: 280, 560, 1,120
or 2,240 at low, medium, high and ultra high, Gemini 3's and 4's figures; an image at no named resolution, or sent any
other way, counted by its characters; the longest
reply it asks for and the pictures it asks for: Gemini's image output, `candidateCount` of them, at the `imageSize` it
names, `pictureSize`, or null for the provider's default, and the `model` it asks for, from the body's `model` or
Gemini's `/models/<model>:` address, or null), and the call doesn't
go out when opening it fails; then the meter reads the provider's own figures (cache-hit, cache-miss and output tokens
in DeepSeek's, the OpenAI-style or the Anthropic form, Gemini's `usageMetadata` and its pictures, or a stream's last
usage) and finishes the call before handing back its answer, a streamed reply when its stream ends. A failed call used
nothing; a cut or figureless call is recorded as an estimate from its size (`callFigures`, which the recorder and
`counting` share). Work run inside `meter.counting(calls, work)` also hears what each of its own AI calls used, once
it ends, and nothing else the same person or bot does meanwhile: a discussion's cap counts its turns' calls so (D-115).
A call made outside tracked work belongs to no one: it goes out unrecorded, and each one logs one warning in the
server's log (`fastify.log`, through `logUntrackedCalls`), `{ event: "ai_call_untracked", caller, kind, provider, work }`
with the message "An AI call was made outside tracked work, so no home's usage records it.", never what it sent. Work
done outside tracked work on purpose runs inside `untracked(caller, work)`, which names its caller and needs one (a
call no site named logs `unnamed`), so a host can see whether each is legitimate before refusing them (D-73, amended 6
Dec 2026): `bots.app-button-rules` (an app's button matching the person's approval rules to its change),
`bots.answer-once` (`bots.answerOnce`, when a copy asks outside tracked work), `tests.template-check-players` (the
template check's AI-played person and judge) and `tests.template-check-ready` (the template check's first call to each
text kind, `scripts/check-templates.mjs`); `tests/server/meter.test.js` lists them and fails on an unnamed one. A computer's time is
opened ten minutes at a time as it wakes (computerManager's `withTime`, `meter.startComputerTime`), and one that can't
start lets it go (`release`) and counts nothing; `computerTime.js` renews it before each block runs out while it's
awake (frozen too, D-199), each renewal recording the whole seconds since the last record
(`renewComputerTime(ticket, seconds)`), puts it to sleep when a renewal is refused (`TIME_REFUSED`; seconds a renewal
couldn't record stay owed), and records the rest once it sleeps, or when its server stops (`stop()`, D-19), for every
computer still awake there (`finishComputerTime(ticket, seconds)`, D-206; until 2 Dec 2026 a computer was counted a day
at a time). A server that crashes loses at most one block of each computer awake there.
Commands' computation is opened ten minutes at a time (`meter.startComputation`, `COMPUTATION_BLOCK_SECONDS`);
`shell.js` renews it while a command runs, stops the command when a renewal is refused, and records the seconds it ran.

Mercbot's own recorder (`usage.js`, `createUsageRecorder`) counts each finished piece of work for its home, person and
bot (a bot's home, maker and name are read once every ten minutes) and never refuses or stops any: opening always
answers, a command's or a computer's renewal always says yes, and `pausedMessage` is null for every home. A
computer's renewal and its finish each count the seconds they're given (none: no row), each part on the UTC day it
fell, so a block across midnight is two. An AI call's cost
(`cost_nano`, whole nanodollars in bigint) is what its provider reported (DeepInfra's `estimated_cost`,
`reportedCostNano` in `cost.js`), 0 for a failed call, and otherwise null, unknown (D-272: Mercbot keeps no price list,
so a call whose provider reports nothing, an estimate's too, has no cost it could know); a computer's and a command's
seconds are counted as use with no cost. A call of unknown cost adds nothing to a total's `cost_nano` and is counted
apart in its `unknown_cost_calls` (`measuresOf`), never as $0. Each
finished piece of work adds to `usage_daily` (by home, day, bot, person and kind, kept 13 months) and `usage_monthly`
(by month, kept for good), and an AI call and each block of a computer's time awake keep their own row in `usage_events` (kept 14 days in
daily partitions), in one transaction, again if a first use of a row raced another server's. `computer_days` kept the
day each computer was last counted while computers were counted by the day; nothing writes it now. The measures are
calls (none for a computer or commands; a computer's days before 2 Dec 2026), estimated calls, cache-hit, cache-miss and output tokens, images, seconds,
`cost_nano` and `unknown_cost_calls` (`20270114120000_usage_unknown_cost.cjs`, which also lets `usage_events.cost_nano`
be null). `spentSince({ workspaceId, userId, botId, chatId?, since })`, a goal's spending in dollars, adds up the
calls' own rows while they're kept and the daily totals after that; with `chatId` (a goal's, D-48 amended 2026-12-12)
only that chat's calls (`chatIs`, by `ix_usage_events_goal_chat`), from the calls' own rows alone, which alone keep
the chat. The account keeps these four tables with what work used and
its cost, and the archive's and the AI warm-ups' claims in a table of their own, `usage_jobs`. The meter's `warmUps`
(`warmUpLedger.js`, for the bots' warm-up of the providers' prompt caches, D-274, `genesis/program/bots/turns.md`)
answers when the latest finished call (`state` "done") on a kind of AI that sent the shared start was within a recent
range of `usage_events` (any home's work with `shared_start`, which the meter's `sendingSharedStart` sets on a bot's
reply's own model calls that send all of their route's warm-up start, never on the Builder's own `build` turns, and
`20270115120000_usage_events_shared_start.cjs` added; a warm-up's own calls, `purpose` `warm_up`, count too, D-274
amended 2026-12-07), and claims a provider's warm-up once across servers (`usage_jobs`, job `warm-up`, the
provider its period). Work a recurring task runs for (a routine's
or a watch's run, `task` in `track()`'s who, D-132) also adds its AI calls and cost to `usage_tasks_daily` (by home,
UTC day and task, with the person it runs as; never a computer's day), and each run adds one there, once, when its
first AI call goes out (`track()`'s `onWork`, then `meter.countTaskRun`, whoever records the work): a run that only says
its home is paused, or whose work is refused, isn't one. The table keeps only a routine's or a watch's kind and no negative
count or cost (`ck_usage_tasks_daily_kind`, `ck_usage_tasks_daily_counts`), one row per home, day and task (its unique
key, which also serves the 30-day read); its rows are deleted after 13 months by the hourly upkeep, a few
thousand at a time, and `spending.tasks(homeId, reader)` adds up the last 30 days by task, under the same reader rules
(`genesis/program/bots/routines.md`).

A copy built on Mercbot may record work its own way (`mercbot.usage-recorder`, an optional capability, `UsageRecorder`
in `types.js`). Its `open` is told the reply length a call asks for (`mostOutput`) and whether the request names one
(`capsOutput`); answering a shorter `mostOutput` on the ticket makes the call ask the provider for no more (`meter.js`).
When the provider's answer says that shorter limit stopped the reply (the OpenAI form's `finish_reason` `length`, the
Anthropic form's `max_tokens`, Gemini's `MAX_TOKENS`, in a body or a stream), its `finish` is told so (`capReached:
true`, with the call's own figures, so what it wrote is recorded as ever), and the call then ends with the refusal the
ticket names (`whenCapReached`: `refuseWork`'s message, code and notice), as work refused before it starts does: a bot
says the notice in place of a reply its limit cut, with no visible words yet (a model that thinks first) or only part of
an answer. A body's call throws it once recorded; a stream ends with it. A ticket without `whenCapReached`, a call its
own limit cut, and Mercbot's own recorder, which never shortens a call, hand the reply back as ever. The meter then calls its `open`, `finish`, `release`, `startComputerTime`, `renewComputerTime`,
`finishComputerTime`, `startComputation`, `renewComputation` and `finishComputation` in place of Mercbot's own, and the
meter's `spentSince` and `pausedMessage` are its (D-206: `startComputerDay`, `countComputerDay` and `computerDay` are
gone, and a copy's recorder with only those fails every wake). Its `open`, `startComputerTime` and `startComputation`
may refuse work before it starts by throwing `refuseWork(message, { code, notice })` (`@local/account/meter`: a 402
carrying `params.notice`, what a bot says in place of the work), and its `renewComputerTime` and `renewComputation` by
answering false. Its `renewComputerTime(ticket, seconds)` gets, each block, the whole seconds awake since the last
record, to count then, and its `finishComputerTime(ticket, seconds)` only the rest (0 or more): the two add up to the
time awake. Its `spending` (`summary`,
`report`, `exportCsv`, `tasks`) answers the spending routes in the same shapes, which it may add to, and its
`archivedColumns` are the whole-number columns it adds to `usage_daily`, archived after Mercbot's own and summed in the
archive's check. `createSpending` and `createReports` take `spend`, the totals' measure that is what was spent
(`costNano` unless a copy names another). Without such a copy, the account uses its own recorder, `spending.js` and
`reports.js`.

Work refused before it starts: `refusalOf(error)` (`@local/account/meter`) finds a 402 in an error or its causes and
answers its message and notice. Mercbot itself never refuses, but its code says why when a copy's recorder does. While
`meter.pausedMessage(homeId)` answers a message, new replies (each bot's turn in a chat), routines, Apps tasks, goal rounds, template
drafts, teaching and computer wakes don't start (402 `work_paused` for a bots route); running steps finish, and nothing
is deleted. A bot says the notice to each message a person sends, and once for background work (routines, Apps tasks
and watches: `pausedNotice` in `backgroundRuns.js`), whether the home is paused before the turn or a step's work is
refused part-way (botReplies' `pausedTurn`, once per bot in a chat with several); a lesson the notice and a template draft
nothing drafted. A refused computer's day keeps it asleep with the message, a refused command answers `unavailable` with
it, a command whose renewal is refused stops ("It was stopped because its home's work is paused."), and a refused Vault
photo sends nothing. The page counts every 402 (`refusedWork` in `accountApi.js`, into `workRefusals`), so a shell part
a copy adds can read again at once. A refusal may name what one person has to do first (`refuseWork`'s `ask: { userId, title, body,
actionLabel, code }`, D-281): met in a bot's turn it becomes a card in that chat for that person alone, the bot is told in
fixed words who has to do what and that the card is there, and that person's pages hear bot-events `refused`, which also
counts into `workRefusals`; the card's button calls the copy's `extensions.answerAsk({ code })`, then the card is answered
and the bot speaks again (genesis/program/bots/turns.md).

Spending (`spending.js`, `reports.js`), read from the totals, never by adding up calls; days and months are UTC's.
Owners and admins see the whole home, a member their own use (`readerOf`: managing is `workspace.settings.update`).
What's spent is the totals' `cost_nano`, what the work cost at its AI providers, and, beside it, `unknownCalls`, the
calls whose cost is unknown (D-272; only when what's spent is `cost_nano`, as a copy's own measure is always known).
`GET /api/w/:home/usage` answers `{ scope, month, monthNano, unknownCalls, note, attention, action }`: this month's spending the reader sees, and what a copy built on
Mercbot adds under it in the account menu (a line, whether it needs the reader's attention, and the label of an item
that opens Settings → Spending; null, false and null in Mercbot's own). `GET …/spending?from=&to=` is a report of 1 to
366 days, `{ scope, from, to, daysKept, totalNano, unknownCalls, byDay, byKind, byBot, byPerson }`, each row with
`spentNano`, by day, kind, bot and, for owners and admins, person, and each day's, kind's, bot's and person's with its
`unknownCalls`, the calls of unknown cost counted apart (D-272), which the screen shows as "$X + unknown" or "Unknown" (a day in the chart's words and on hover; its bar is what's known): from `usage_daily` within its 13 months, and a whole older month from
`usage_monthly`, without days; any other range older than 13 months is 400 `report_range_too_old`. Each `byKind` row
has its `name`: **AI** (the premium and the economy AI, D-72, one row, its cost what each piece of work cost and its
`calls` the AI calls, Q32; the totals keep the two kinds apart, as routing needs), **Pictures and photo reading**, **Computer time** and
**Commands**. A copy built on Mercbot may name the kinds its way (`createReports`' `kindNames`), and kinds given one
name are one row. Work no person asked for (a chat's computer, a bot tidying its memory) is the person row named
**Bots' own work**, which the report explains under it.
`GET …/spending/export?from=&to=` is the same as a CSV, one line per day, or per month for an older month, bot, person
and kind name (the two AI kinds' rows added up into one **AI** line, even across a page), with the columns Bot, Person,
Kind, Uses, Pictures, Seconds, Spent (USD) and Uses of unknown cost (D-272: Spent is the known cost, and a line whose
cost is all unknown leaves it empty, never 0; a copy whose spending is its own measure has no such column), streamed a page of totals at a time, formula-like names prefixed with an
apostrophe. No route answers a bot's spending on its own, and no bot shows a
price (D-73, the owner, 2026-11-20): what each bot cost is the report's `byBot`.

Retention (`retention.js`), every server each hour: `mercbot_charge_partitions()` (the migration's) makes the
partitions ahead and drops per-call days older than 14 whole. Each month of daily totals older than 13 months is
claimed in `usage_jobs` (`claimJob` in `jobs.js`: one server at a time, and a claim left by a server that died is taken
by another after an hour), written to `<files folder>/usage-archive/daily/YYYY-MM/homes-<from>-<to>.csv.gz` (one
file per 100,000 homes by id, with a copy's `archivedColumns` after Mercbot's own), read back and checked against the
database (its rows, and the sums of `cost_nano` and the added columns), and its partition dropped by the server holding
the claim with its row locked; archives older than seven years are deleted. With the files bucket (D-91) a month's
files are sent to it before its partition drops, and old months are found and deleted in the bucket, through the
working copy the files feature hands over (`mercbot.account.sweeps`'s `useFilesSync`, retention's `filesSync`); while the bucket isn't
available, or a configured files folder without a bucket lacks its marker, nothing is archived. Every server also sweeps once as it starts serving.

Providers (D-16): Mercbot runs on the deployment's own provider keys. It has three kinds of AI (D-72), `AI_KINDS` in `providers/index.js`: the premium AI,
the slower, cheaper AI and images. Each has two settings, `AI_<KIND>_PROVIDER`, the type, which picks the provider's layer,
and `AI_<KIND>_API_KEY`, and accepts one type for now: `together` (Together AI, DeepSeek's Flash model), `deepinfra` (the
same model at DeepInfra) and `gemini` (Google's Gemini image model). A provider's layer is one module in `providers/`:
its API address, model, billing page, and what its API needs (DeepInfra's Flex tier and its
balance, Gemini's pictures); none lists prices (D-272). A picture request asks for no more output than its picture at
the size it names (1K when none: 1,120 tokens, 2K 1,680, 4K 2,520, Google's counts for gemini-3.1-flash-image) and
1,024 more for its thinking and any text (every picture call measured wrote 373 to 407 tokens beyond its picture), or less when it names less (`providers/pictureLimit.js`, applied in `aiFetch` for `pictures` work). Every kind is optional: `startServer` refuses to start only while a kind names a type it
doesn't accept, or, in staging and production, while `MERCBOT_TRACE_DIR` (the meter's development trace, which writes
every request to the AI and its answer to disk) is set (`checkAiSettings`, `aiSettingsProblems`), with one sentence per
setting to fix; a provider setting's value is said back only when it looks like a type, so a key put there by mistake
never reaches the log. `aiReady(env, kind)` says whether a kind
has an accepted type and a key, and `aiSettingsNeeded(env, kind)` names the settings it still needs; `aiFetch` for a
kind that isn't ready fails at once, naming them, and sends nothing. Without the premium or the economy AI, bots are
off: `botsAiOff(env)` is the sentence a bot says in place of new work ("Bots can't work on this copy of Mercbot yet:
its AI isn't set up. Whoever runs it sets …, then starts it again."), and `botsMeter` in
`packages/bots/src/server/model.js` gives it to the bots feature as every home's pause, through the meter's
`pausedMessage` (D-73): bots start nothing new and say why, and a new bot's welcome uses its standard words. Tests built on
`createServer` skip the check.

Every key a copy can be given (D-72, amended 2026-11-12): `KEYS` in `packages/account/src/server/keys.js` lists each
one, what it's for, the settings that give it and what's off without it, from the AI kinds to the public address,
the Vault key, email, the apps to connect, the GitHub App bots' commands push through (D-128), visitors' sign-ins, the
human check, the files bucket and another Mercbot to link to. Mercbot starts without any of them. `startServer` logs one line for each setting a feature that's off still
needs (`missingKeyLines`: "<SETTING> isn't set, so this is off: <name>. <what's off>"); a kind on the stand-in model is
on without its key, and a copy with one of its own apps to connect accounts with (Google, Microsoft or GitHub) is a hub
itself (D-31), so it names no other Mercbot to link to. It names only the keys the server's role uses (D-131, `serverRole.js`): every one on a web server,
and on a computers server the premium AI, the Vault key, the Google app (the Drive key of a home whose files are in
Google Drive is renewed where its computer runs) and the files bucket, each with its `computers` text, which
says what's off there. Every key decides: the others' `computers` is null, since only web servers use them
(`tests/server/keys.test.js` fails for a key that doesn't say). `keysOf(env)` gives each key's settings, whether each is set (never a value) and `set`, `partly`
or `missing`, for a screen that lists them. Both take a list of entries in `KEYS`'s shape as well, `KEYS` by default,
for a copy built on Mercbot that lists and checks its own keys the same way.

A test copy's stand-in model (D-83): with `MERCBOT_TEST_AI_URL` set, outside staging and production (`APP_ENV`, D-87;
`standInAddress`), `aiKind` gives every kind (but, in a Preview that says so with `MERCBOT_PREVIEW_AI_KEYS=1`, one with its own
key) its provider's layer with the stand-in's address (`<url>/<kind>`) in
place of the provider's, no balance or billing page, the name "Stand-in model, in place of <provider>" and
`standIn: true`; no key is needed (startup's check skips it) and none of the provider's is sent. `aiFetch` then sends
only under that address and refuses any other before it goes out, and Gemini's layer is called with the layer's
`baseURL`, so pictures and photos go there too. A screen that lists the kinds can say from `standIn` that the key
isn't needed. Every
Preview (`bin/develop.js`) and Test Preview (`tests/support/browserTestServers.mjs`) empties every credential-shaped setting, and every live payment key whatever its
name (but a
payment provider's test-mode key, known by its prefix, which can't move money, D-116) and serves
Mercbot's stand-in model (`tools/standInModel.mjs`, through `tools/previewAi.mjs`, in tools/ so a composition keeps it)
on a local port and sets it, with each kind's type and no key, so nothing it asks of its AI reaches a provider. A
Preview gives its AI keys back first (`aiKeysOf`, D-118) and sets `MERCBOT_PREVIEW_AI_KEYS=1`, which only
`develop.js` sets: a kind with its key uses its provider, the rest the stand-in, and a test copy that inherited keys
stays on the stand-in;
staging and production ignore the setting and behave as before.

What each kind of work runs on (D-59, D-72) is one table, `WORK` in `packages/account/src/server/providers/index.js`: people's chats
(a Builder's too), requests between bots, app buttons' tasks and the bots' browser steps on the premium AI; the
Builder's replies (`build`) on the slower, cheaper AI; background work (routines, watch runs, finished background
commands, goal rounds and summaries) on its Flex tier; pictures on images. The kind of work is carried by
`meter.track({ work })` and read with `currentWork()`. `modelSettings(env, work)` gives a text model client that work's
provider address, model, key and `aiFetch`; `createChatModel(env)` in `packages/bots/src/server/model.js` makes the
bots' one chat model, which the bots feature makes once and passes down (D-54), with a model per work, in the OpenAI
style. Pictures go through the images kind's layer (`makePicture` in `pictureMaker.js`).

Mercbot keeps no feedback or contact messages: a copy built on Mercbot adds its own.

Who runs this copy: the account's `runsThisCopy(userId, options)` (part of `mercbot.account`) is the one answer, which
a home's website asks before anyone chooses a folder on this computer (D-84). It asks `mercbot.copy-runners`, an
optional capability answering `runsThisCopy`: in Mercbot, the single-user package's, its one person (D-81); a copy
built on Mercbot that leaves that package out may name its own. Without it, nobody runs the copy, so nobody there can
choose a folder.

The AI providers' failures: `keepingErrors` in `meter.js` wraps each kind's fetch and, inside tracked work, hands every
request that throws (unless its caller stopped it, one that ran out of its own time counting, or its recorder refused
it, `refusalOf`: nothing reached the provider, or its limit cut the reply) or gets an error status to
the meter's `recordError`, without waiting on it: the kind, provider, status and the provider's words up to 300
characters, `withoutSecrets` (the key, any word holding 8 of its characters in a row and any long token taken out). The
account feature's `recordError` is the `record` of `mercbot.provider-failures` when a feature provides it (an optional
capability, `AiFailures` in `types.js`), and otherwise `logAiFailure`: one line in the server log, such as "The images
AI's provider gemini failed with 500: Internal error". Mercbot keeps no table of them.

The first account-menu line is **Spending**, with this month's figure; its box (`MercbotSpendingBox.vue`) adds the
month, whose figure it is ("Everyone in this home" or "Your bots' work for you") or, in its place, the summary's `note`
(shown as needing attention when `attention` says so), an item named by the summary's `action` when there is one, and
See spending. See spending opens Settings → Spending (D-73); the summary's action opens the section a copy names for it
(`extensions.js` `spendingActionSection`, Spending unless it names another, D-226's 2026-12-07 and 2026-12-23 amendments). On a computer the box opens beside the line under the
pointer, and a click on the line itself opens Settings → Spending, as See spending does. On a phone (under 600px, `usePhone.js`), which has no pointer to hover with, it sits in the menu under the line,
in the same words; the menu is then as wide as the phone less 16px each side, its own items and the box's 48px tall
and its words 14px. Help and support's items likewise open beside their line under the pointer on a computer, and on a
phone under it, in the menu, each tap of the line (or Enter on it) opening or closing them while the menu stays open,
each item 48px tall; there the arrow keys move among its items and the left arrow closes them, back on the line (`MercbotInlineSubmenu.vue`). When the month's spending can't be read, the line says "Spending couldn't be
read just now. Open this menu again to retry." instead of checking forever, and opening the menu asks again. Above the composer the shell shows the parts a copy built on
Mercbot adds there (`extensions.js` `shellParts` whose `place` is `notice`): each gets `pulse`, the open chat's
message count, and may emit `open-settings` with a section's `value` to open it. Mercbot adds none. The shell opens a
Settings section for `?settings=<section>` (a link in an email, back from another site, a reload), and the address
names the section shown for as long as Settings is open (another section replaces it in place, closing takes it out),
leaving the rest for the section to read; a bot's `&bot=<id>` is read once and taken out (`useShellDialogs.js`). The sidebar shows no bot's price, with
the pointer over it or not (D-73, the owner, 2026-11-20).
Settings → Permissions holds the auto-review switch and the Always ask and Allow without asking rule lists; a rule's ×
deletes it at once, said in the snackbar ("Deleted the rule “<rule>” from <list>.") with Undo, which adds it back; a rule the
server refuses keeps its words in the field, to put right or try again, and rules that didn't load say so with Try
again.
Settings' on/off switches are `MercbotSwitch.vue`. One disabled, for good or while its change saves (Your account's Notifications on
this device, Auto-review), reads as disabled (`aria-disabled`), looks it and ignores
clicks, Space and Enter, but keeps the keyboard's focus: the disabled attribute would drop it to the page at once, so
Tab would start over from there (`tests/client/mercbotSwitch.vitest.js`, `installed-app.spec.ts` notifications).
Settings → Main bot and Builder (`MercbotSettingsMainBot.vue`, D-119) shows the home's main bot and its Builder, each a
picker from the home's active bots for those who may (the main bot: the home's owners and admins, `PATCH …/bots/:id
{ main: true }`; the Builder: whoever `GET …/builder` says `canManage`, `PUT …/builder`), else each name with "Only the
home's owners and admins can change these."; the home's bots that couldn't be read say so with Try again, never
"None". Settings → Bots' common knowledge (`MercbotSettingsCommonKnowledge.vue`,
D-113, D-119) lists the home's common knowledge (`genesis/program/bots/knowledge.md`). A bot's card links to both
(`open-settings` with `main-bot` or `common-knowledge`, through the details panel's `openSettings` command and its
`section`).

The account menu also has Help and support and Settings. Help and support opens a Help centre
tab on `/help` (a page at `/help/<slug>`, both on the `help` surface), the shortcuts sheet and About. A person's own copy has no other account and no signing out (D-81). A
copy built on Mercbot adds its own there (`extensions.js`): menu items (`accountMenu`, each `{ title, icon, place, run
}`, before Help and support for `place` `menu`, at the end of Help and support for `support` and at the menu's foot,
after Settings and a divider, for `foot`, such as Add another account and Sign out; choosing one closes the menu and
calls `run`), dialogs beside the shell's (`shellParts` with no `place`, each `{ component }`, given the open chat, the
amazing place open (`place`: `own` for the person's own chat with Mercbot, `den`, `quiet`, `room`, or "" outside amazing
mode, `amazingPlaces.js`) and the shell's `notify` and `failure`, holding the shell's shortcuts while its own dialog is
open through the chat's `holdKeys`, and opening the person's private chat with another person through its
`openPerson(userId, line)`, made the first time, `line` left ready in its message box and never sent, unless a message is
begun there, `shellChat.js`), tools beside a help page's Copy for AI and Plain text (`helpPageTools`), help pages
(`help/extensions.json`, which `helpGroups.js` adds to Mercbot's group of the same name or as a group after
Mercbot's, refusing a page listed twice) and what About says about updates (`aboutUpdates`, null for `updatesLine`).
The Help centre's search reads the pages the first time something is typed, one read at a time; pages that couldn't
load say so ("The help pages couldn't load. Type again to try again."), and "Searching…" shows while they're read; a
search that finds nothing says "Nothing matches “<words>”. These pages may help:" over General questions and answers
and Fixing common problems, chosen as results are.
A help page whose text can't be read says "This help page couldn't load. Check the connection and try again." with
Try again. It works by keyboard as a combobox: Down and
Up choose a result, Enter opens it, Escape clears the search. Copy for AI says "Couldn't copy" when the browser
refuses.
About shows the version and build date from the build (a reproducible build's from `SOURCE_DATE_EPOCH`, so the same sources build the same files), and copies version, build time, channel and system,
saying so, or in place when the browser won't copy.

Settings is a 900×655 window over the app, with a section
list on the left, the home's sections only (General, Computer, Permissions, File storage, Website where a copy has it, Templates,
Main bot and Builder, Bots' common knowledge, Recurring tasks, Vault, Spending, Mercbot account, About;
`settingsSections.js`, with a copy's own sections in their place; to a member only General, Computer, Permissions,
Templates, Bots' common knowledge, Recurring tasks, Vault, Spending, Mercbot account and About, the others
`forManagers`, D-323, visibility only) and grouped
cards on the right. Every control applies at once. Its dropdowns (`MercbotSettingsSelect.vue`) work by keyboard as a
listbox: the arrows, Home and End move, Enter and Space choose, Escape closes without choosing, and focus goes back to
the button; a search in one that matches nothing says "Nothing matches “<typed>”.". A refusal in any section reads in
the server's words, else the section's own sentence followed by why (on Mercbot's side, with the failure's reference,
or Mercbot not reached; `accountApi.js` `saidByServer`, D-220, D-312), and a button that starts
work (a copy's General action, Home name's Save, a Permissions rule's Add or delete, Reset, a Vault save) is pending
while it runs, keeping its focus, and sends once. Ctrl+, and the menu's Settings
open General; the palette's section commands (found by their titles and by what's in them: passwords, budget…) and
See spending open their section. What is the person's own (their profile, their homes, their notifications) is on Your
account (`genesis/program/accounts/settings.md`), which the menu's Your account, General's Your account and the
palette's Your account (found by "notifications" too) open. A section a copy adds for some people (`settingsSections` with `visible`)
opens by name, by `?settings=<value>` and from the palette (which asks the first time it opens) when its `visible()`
answers yes, and All settings when it answers no or fails (`useShellDialogs.js`, D-226's 2026-12-07 amendment). One of
Mercbot's own sections `forManagers`, named by a member's address or command, opens All settings too (D-323). Beside each section's title, Help opens its heading of the help's
Settings and notifications page in a tab of its own (`settingsSections.js` `helpFor`). The palette also offers the
Help centre and each of the person's homes ("Home: <name>", which opens it).
×, Escape or a click outside closes it. The sections:
- **General:** the account (name, email with copy, Your account to the person's own
  page, and the actions a copy built on Mercbot adds, `extensions.js`
  `generalActions`, each `{ title, confirm, run }`, such as Sign out, calling `run` once the person confirms when it
  has a `confirm`);
  Theme (saved to the account); Accent,
  Language (searchable, own name plus English name), Spell check (the message box)
  and Microphone (the browser's inputs); Home, for everyone in it: Home name (`MercbotHomeName.vue`, D-103: its
  owners and admins rename the home with Save, on JSKIT's `PATCH /api/w/:workspaceSlug` through `homesApi.js`
  `rename`, and the sidebar and the home switcher show the kept name at once; members see it read-only); Time zone
  (searchable, with the time now);
  and the approval rules. Language, timezone, spell check and microphone are kept on the
  device. Replies send the language and time zone, and bots reply in that language.
- **Computer:** Update (always up to date) and Reset, which asks first and then calls
  `POST /api/w/:workspaceSlug/computers/reset`: the computers of the chats the person is alone in sleep on their
  owner server and have their browser profile and sign-ins deleted; a chat with other people keeps its computers, which
  are theirs too (D14; one computer is reset from the chat's details, `genesis/program/computer/bot-computer.md`).
  It answers `{reset}`, or 502 naming how many couldn't be reset.
- **Templates (D-98):** the home's own templates with their tag, description and "Used by N bots", for everyone;
  owners and admins Edit (the draft screen, Save after "Changes reach N bots from their next reply") and Delete one no
  bot uses; a save refused says why in the server's words, else "The template didn't save. Try again."; while they
load, rows in their shape, and a failed read says "Your home's templates didn't load." (or the server's refusal) with
Try again. Its rules and
  routes are in the bot templates module (`genesis/program/bots/templates.md`).
- **Vault (D-17, D8, D-263):** the home's password and secret manager, used by its bots in any chat of it. Tabs with
  counts (All, Logins, Cards, Secrets, Contact info), search, and, for the home's owners and admins only, New item
  (login, card, secret, contact info, Import from a CSV file) and each row's Change and Delete; a member reads "Owners
  and admins change the Vault.". `GET/POST /api/w/:workspaceSlug/vault`, `GET/PATCH/DELETE
  /api/w/:workspaceSlug/vault/:itemId` and `POST /api/w/:workspaceSlug/vault/:itemId/reveal`, the home's routes, keep
  items in `vault_items`, the home's, each with who added it (`madeBy`, null once their account goes). `GET` answers one
  page of 50, newest first (`?kind=` a tab, `?q=` words in an item's label or plain fields, never its sealed secret,
  `?after=` the page before's `next`), with each tab's count on the
  first page (one read grouped by kind); the page (`src/components/mercbot/vaultList.js`) sends the tab at once and the
  search once typing pauses (a page closed while the person types searches nothing), and Show more reads the next page.
  A page reads its home's items, or a tab's, in id order and stops at the page's end, the same rows whether other
  homes' items are older or newer (concurrent indexes `ix_vault_items_home_id` on `(workspace_id, id)` and
  `ix_vault_items_home_kind_id` on `(workspace_id, kind, id)`, migration `20270110140100`). `GET …/vault?ids=12,15,40`
  (`account.vaultItemsById`, what a chat's Vault cards read together) answers `{ items }`, those items as the list shapes
  them, newest first, in one statement, only the home's own: another home's or a gone id is left out, as the single
  read 404s it. Digits only, comma-separated, at most 50 distinct: else 400 `account_vault_ids_invalid` "Name the Vault
  items by their numbers, separated by commas." or 400 `account_vault_ids_too_many` "Ask for at most 50 Vault items at a
  time."
  New item's kind, chosen in Settings' title row before the Vault section has loaded, opens once it has, and choosing
  the same kind again opens it again. The first page loads as rows' shapes, a failed read
  says so in place with Try again, and an empty tab ("No <kind> saved yet.", with " Use New item to add one." for
  owners and admins) differs from a search that found nothing, which offers Clear search. Only the home's owners and
  admins add, import, change, delete and read a photo for it (`mustManageVault`, also `@local/account/manage-vault` for
  a chat's Vault card, checked before anything else: 403
  `account_vault_manage_forbidden` "Only the home's owners and admins can change the Vault."). Changing an item
  (`updateVaultItem`, `MercbotVaultItemDialog.vue`, shared with New item and a chat's Vault card) keeps its kind, and a
  hidden field left empty keeps its saved value; the merged item is checked and sealed as a new one is. Once anything
  is typed, a Save the dialog can't take says why, in `vaultProblem`'s words (a polite live note); the dialog lets go
  of what was typed once it has finished closing (`MercbotDialogFrame.vue`'s `after-leave`), unless it opened again
  meanwhile. Show (the row's
  eye, `vaultReveal.js`, `MercbotVaultShown.vue`) is for everyone in the home: `revealVaultItem` answers a login's
  password and notes, a secret's value and notes, or a card's number, code and billing address (contact info: 400
  `account_vault_nothing_hidden`), with `Cache-Control: no-store`; one item shows at a time, each value with Copy, and
  is forgotten on Hide, another Show, leaving the screen or after a minute. An item not in the home is 404
  `account_vault_item_missing`. **Fingerprints** (D-263, second amendment of 2026-12-16): a bot's posts are blanked
  of every login's password and secret's value in the home's Vault without opening any. Each value is kept, beside
  its sealed copy, in `vault_fingerprints` (`vaultFingerprints.js`): its length, a keyed rolling tag and a keyed
  fingerprint (HMAC-SHA256), both under keys derived from the home's own Vault key (`vaultKeys.js` `fingerprinter`,
  D-264), never the value or a plain hash of it. Adding, importing, changing and the secure form's `saveLogin` write it
  in the item's transaction; a change of value or a deletion retires the old row (`retired_at`), never deletes it, so
  the old value, which a chat may hold or its site still take, stays blanked for as long as the home (the rows go with
  the home). `vault_items.fingerprinted_iv` names the sealed value a fingerprint was made from: an item saved before
  fingerprints (or changed by the release before) is fingerprinted, its value opened that once, the first time its
  home's posts are blanked (`fingerprintLeft`, found through the partial index `ix_vault_items_unfingerprinted`, empty
  once all are done); the upkeep that seals values again under their home's key keeps the fingerprint, as the value is
  the same. `vaultBlanker` answers the blanker for a turn in two reads whatever the Vault holds (the home's fingerprints,
  through `ix_vault_fingerprints_home`, and its items with none): a text's windows of each distinct length are rolled
  over once, and only a window whose tag is one of the home's has its HMAC computed and matched, so the cost follows the
  text's length times the distinct lengths, never the Vault's size (about 2 ms for a 20 KB reply with one length, 15 ms
  with ten, one HMAC each). Values shorter than 4 characters aren't blanked; a value is matched exactly, case and all. What makes an item complete is one set of rules,
  `packages/account/src/shared/vault.js` (`vaultProblem`), which the forms, the CSV import's preview and the server
  all check. Contact info is plain. A login's password and notes, a secret's value and notes, and a card's number,
  code and billing address, are sealed with AES-256-GCM under `MERCBOT_VAULT_KEY` (32 bytes, base64), each opened
  only with its whole 16-byte tag (`authTagLength`, so a tag cut short is refused; `tests/server/vaultCryptoTag.test.js`); only the website
  and username, a secret's name, or the card's brand, last four digits and expiry, stay plain. Card numbers must pass
  the Luhn check and expiry is MM/YY. Without the key, logins, secrets and cards are refused with 503 ("… Contact info
  can still be saved; whoever runs this copy sets MERCBOT_VAULT_KEY."). Each home's hidden values are sealed under a key of its own (D-264, `vaultKeys.js`,
  table `vault_home_keys`), stored only locked by a key keeper: a copy's (`mercbot.vault-keeper`, contract `VaultKeeper`
  in `types.js`), else OpenBao's transit engine when all five `MERCBOT_OPENBAO_*` settings are given (D-285,
  `openBaoKeeper.js`: AppRole sign-in, the home's id as derivation context, https outside this machine in staging and
  production, some but not all five stopping the server; given `MERCBOT_OPENBAO_CA_CERTIFICATE`, PEM, it trusts that
  private authority alone for OpenBao's certificate, its name checked, and one that isn't a PEM certificate refuses every
  home key), else Mercbot's own under `MERCBOT_VAULT_KEY`
  (`localKeeper.js`); a keeper that fails is 503
  `account_vault_keeper_missing`. Values sealed before (`v: 1`) still open, and the web servers' upkeep seals them again
  and moves keys to the keeper in use, re-locks them under the newest version after the keeper's own key is rotated
  (`currentPrefix`, `relock`), walking forward by id, 2,000 rows a run, each run going on where the last stopped, on whichever web server that ran (kept with the hour's claim, `usage_jobs.details.resumeAfter`, D-15), and leaving (and logging) a row it can't open; each search reads
  only the rows it moves (partial index `ix_vault_items_sealed_before`, the keeper index). The bots get the home's logins that mention a site's domain opened (`openLogins`, narrowed in the query), what blanks
  the Vault's values out of replies (`vaultBlanker`, bots `vaultLogins.js` `vaultBlanking`, above), and the secure form's
  login sealed by `saveLogin`.
- **Every other secret Mercbot keeps (sealed values, the decision after D-316)** goes through the same key keeper: connected
  accounts' keys and API credentials, sign-ins' PKCE verifiers, kept withdrawals, apps' registrations, the link to a
  hub, a sign-in this copy lends a linked copy, scripts' secret web headers, a home's storage and website details, and
  bots' saved browsers. The account hands them over as `mercbot.account`'s `sealed` (`sealedValues.js`, contract
  `SealedValues` in `types.js`; the packages that seal take `mercbot.account` as an optional capability, and without it,
  or without any keeper, seal nothing and say so as before). Each value is sealed with AES-256-GCM under a key of its
  own, and that key is stored with it only locked by the keeper in use (a copy's own, else OpenBao's transit engine, else
  Mercbot's own under `MERCBOT_VAULT_KEY`), with its column as the keeper's context ("plugin_accounts:tokens"); the value
  itself is bound to its row as additional data ("plugin_accounts:tokens:42"), so a value copied to another row or
  column is refused ("A sealed value didn't open: it was sealed for another place, or it changed."). Stored as
  `{ v: 3, keeper, key, iv, tag, data }`, or for bytes the mark `MBSEAL3`, a header naming the keeper and the locked key,
  then the sealed bytes. A row sealed before its id exists is sealed for a key that names it for good (its home for
  `file_storage` and `home_websites`, its home and address for `app_web_access`, its registration key for
  `connector_apps`, its state for `oauth_states`), or sealed in the transaction that made it, once it has its id
  (`plugin_revocations`, `bridge_link`). An unlocked key is kept in the process five minutes (1,000 at most), so a value
  read again soon asks the keeper nothing; a keeper that fails is 503 `account_vault_keeper_missing`, said once in the
  log without any value; no keeper at all is 503 `account_sealed_values_unavailable`. A value sealed before (`v: 1`,
  under `MERCBOT_VAULT_KEY` itself, unbound) keeps opening. The re-seal upkeep (`sealedUpkeep.js`), claimed hourly on
  one web server (`usage_jobs`, job `sealed-values`), walks every column its owner added (`addColumn`, made with
  `sealedColumn` on the owner's own handle, whose table adds `SEALED_COLUMN_SEARCH`'s `idAfter`) a batch of 100 rows at
  a time, at most 20 batches an hour, each batch one read and at most one write that changes only rows still holding
  what was read: a value sealed before is bound and sealed anew, one another keeper locked has its key locked by the
  keeper in use (Mercbot's own → OpenBao, once given), one locked under an older version of OpenBao's key has its key
  rewrapped under the newest by OpenBao itself. It goes on where the last hour stopped (`details.position`), stops at the
  keeper's own failure, leaves and logs (by column and row alone) a value that doesn't open on its row, and once a pass
  has walked every column it reads nothing more until the keeper in use, its newest version or the columns change
  (`details.doneFor`). A sign-in's verifier (15 minutes) isn't walked, nor a saved browser, which is sealed anew each time
  the computer sleeps or its cookies change. Mercbot's own keeper has one version: changing `MERCBOT_VAULT_KEY` is
  changing keys, not rotating one, so a copy without OpenBao has nothing to rotate. Tests: `sealedValues.test.js` (bound
  values, the old format, OpenBao's seal, open, rotation and moving, an unreachable keeper) and
  `sealedReseal.integration.test.js` (batches at 10 and 300 rows, binding, stop and resume, a done pass, one server an
  hour, a value left, local → OpenBao → rotation).
  - **Import from a CSV file** (`MercbotVaultImport.vue`, `vaultImport.js`): the file
    (at most 10 MB and 5,000 rows) is parsed in the browser with csv-parse; its column names
    are matched to the chosen kind's fields by the names password managers, browsers
    and address books use (`guessKind`, `matchColumns`), and the person can change
    each. The preview shows the count, the first five items with secrets masked, and
    the rows that can't be saved with their reason; another file chosen while one is read is the one shown. `POST /api/w/:workspaceSlug/vault/import` takes
    `{ kind, items: [{ row, data }] }`, 1 to 100 items (`VAULT_IMPORT_LIMIT`), runs
    each through `vaultEntry` and saves them in one `createMany`, all or none; a
    refusal names the file's row (`Row 3: …`, `params.row`). The client sends 100 at a
    time and stops at a refused batch, reporting how many were added and the server's words (else "The import didn't
    work. Try again."); Import again sends
    only the rows not added yet. Closed, the import lets go of the file's rows once it has finished closing, unless it
    opened again meanwhile.
  - **Contact info from a photo** (`MercbotVaultPhoto.vue`, `vaultPhoto.js` on both
    sides; its note says "The pictures AI reads it; Mercbot doesn't keep the photo.", never a provider by name): Scan with camera (getUserMedia, on only while its view shows, which it does
    at once, so Cancel works while the browser asks) or Upload a
    photo makes a JPEG of at most 1600 px and posts it to `POST /api/w/:home/vault/read-photo`
    (multipart field `photo`, at most 8 MB, an image by its bytes). A copy built on Mercbot that checks pictures (D-90)
    checks it first: blocked, or not checkable now, it answers 422 `media_blocked` or 503 `media_check_unavailable` and
    sends nothing on. The server sends
    it once to the images kind of AI (D-72: `AI_IMAGES_PROVIDER=gemini`, `AI_IMAGES_API_KEY`;
    its layer's `readPicture`, model `gemini-3.8-flash` (named exactly, never an alias that moves), the photo at high
    resolution (`MEDIA_RESOLUTION_HIGH`, which Gemini bills as at most 1,120 tokens whatever the photo's size), an answer
    of at most 2,048 tokens (`maxOutputTokens`, its thinking included) at low thinking (the model refuses minimal), so the meter opens it at its real size, through `aiFetch(env, "photos")`
    inside the meter's `track` for the person and the home in the address, so a failure goes to the meter's
    `recordError` and the read is recorded for that home with what it cost, like any AI call, D-73; work a
    copy's recorder refuses (402) sends nothing and the person is told why)
    with a JSON schema of the contact fields but the label,
    keeps nothing, and answers `{ fields }` to fill the form, which says to check them. One photo is read at a time
    (both buttons pending meanwhile); a refusal reads in the server's words, else "That photo couldn't be read. Type
    the details in instead.".
    No key, or a key whose project has no billing (Gemini's 429 with `limit: 0`) or no prepaid credit left (Gemini's
    402), is 503
    `account_vault_photo_unavailable`; Gemini's other 429s are 503
    `account_vault_photo_busy`, its other failures and an answer cut off at its length limit 502
    `account_vault_photo_failed`
    (logged in one line, without the photo), and nothing read is 422. Cards are never
    read from a photo: a card's number never goes into an AI's prompt
    (docs/architecture.md §3.1 rule 2), so the card form has no photo buttons and says
    in a line that a card is typed in.
- **Spending (D-73, D-76):** this month (`AccountSettingsUsageSection.vue`: "This home" with what every bot did to owners and admins, else
  "Your use", saying the home's owners and admins see the whole home), a report of a Day, a Week, a Month or a Custom range of up to a year with a chart by day and the totals by kind
  (one **AI** line, then Pictures and photo reading, Computer time and Commands; `kindRows` adds up kinds of one name), bot and, for
  owners and admins, person, with Download CSV (inside a phone app its signed link, offered once it has come,
  `accountApi.js` `spendingExportUrl` through `serverAddress.js`) (`MercbotSpendingReport.vue`, `MercbotSpendingChart.vue`,
  `spendingView.js`), and How spending is counted: the AI providers' cost of the copy's own keys' work, as each reports
  it, a use whose cost it didn't report shown as unknown ("$1.20 + unknown", or "Unknown", `spentWords`, in the
  account menu, this month's figure, the report's total and kinds and each recurring task's cost), with a chat's computer's time awake and commands counted as use with no cost (D-206). When this month's
  spending can't be read it says "This month's use couldn't be read." with Try again (`MercbotSettingsUsage.vue`), and a report that fails says "The spending report didn't load." (or
  the server's refusal) with Try again, showing no other period's figures under its name; of reads that overlap, only
  the latest one's answer, failure and end of loading count.
- **About:** the version, which updates itself.
- Sections a copy built on Mercbot adds (`extensions.js` `settingsSections`, each `{ value, title, icon, component,
  after, visible }`): one whose `value` is one of Mercbot's own sections takes that section's place (Mercbot's own
  shows while it's hidden), and the others are listed right after the section `after` names, else after About.
  Settings asks each one's `visible` once, the first time it opens, again after a failed answer, and shows those for
  everyone or whose answer was yes (`listedSections`). Mercbot adds none.

DeepInfra (D-58) serves the same model in the OpenAI style. It doesn't think unless asked, and every reply asks itself
(JSKIT's `REASONING.on` sends `reasoning_effort: high`); its layer adds nothing a call didn't ask. A Flex call that's refused or waits 2 minutes goes again at Standard. The meter records
around the layer's sending (`createMeteredFetch`'s `send`), so such a call is recorded once, as the attempt that
answered: the refused or given-up Flex attempt is never counted (Q7).

## Proved by

- `tests/server/accountTables.test.js`, `tests/server/vaultEntryLabels.test.js`, `tests/server/mailSource.test.js`, `tests/server/publicFetch.test.js`
- `tests/server/spendingRoutes.integration.test.js`, `tests/server/accountFeature.integration.test.js`, `tests/server/accountDeletionFiles.integration.test.js`
- `tests/server/vault.test.js`
- `tests/server/vault.integration.test.js`
- `tests/server/vaultChanges.integration.test.js`
- `tests/server/vaultBlanking.integration.test.js`
- `tests/server/vaultFingerprints.test.js`
- `tests/server/vaultHomeKeys.integration.test.js`
- `tests/server/vaultKeys.test.js`
- `tests/server/mediaCheck.test.js`
- `tests/server/publishCheck.test.js`
- `tests/server/workCheck.test.js`
- `tests/server/eventStreams.test.js` (bot and computer streams past the most a server keeps)
- `tests/server/publicAddresses.test.js`
- `tests/server/addressRanges.test.js`
- `tests/client/vaultImport.vitest.js`
- `tests/client/vaultRights.vitest.js`
- `tests/client/vaultPhotoNote.vitest.js`
- `tests/client/vaultItemDialog.vitest.js`
- `tests/client/vaultImportClosed.vitest.js`
- `tests/client/vaultReveal.vitest.js`
- `tests/client/vaultList.vitest.js`
- `tests/server/vaultList.integration.test.js`
- `tests/client/vaultShownCopy.vitest.js`
- `tests/client/vaultItemFieldNames.vitest.js`
- `tests/client/settingsStates.vitest.js`
- `tests/e2e/vault.spec.ts`
- `tests/server/aiKinds.test.js`
- `tests/server/testPreviewAi.integration.test.js`
- `tests/server/keys.test.js`
- `tests/server/meter.test.js`
- `tests/server/computerTime.test.js`
- `tests/server/usage.integration.test.js`
- `tests/server/usageChatTurn.integration.test.js`
- `tests/client/spending.vitest.js`
- `tests/client/helpGroups.vitest.js`
- `tests/client/settingsSections.vitest.js`
- `tests/e2e/settings-sections.spec.ts`
- `tests/server/pausedHome.integration.test.js`
- `tests/client/accountMenuSpendingPhone.vitest.js`, `tests/client/spendingBox.vitest.js`, `tests/client/accountMenuHelpPhone.vitest.js`, `tests/client/accountMenuCreditAction.vitest.js`, `tests/client/settingsVisibleSections.vitest.js`
- `tests/e2e/account-menu-spending.spec.ts`
- `tests/server/vaultCryptoTag.test.js`, `tests/server/sealedValues.test.js`, `tests/server/sealedReseal.integration.test.js` (the sealed values' upkeep)
