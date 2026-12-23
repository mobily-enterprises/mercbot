# Subsystems

## `application` Application shell

Owns the private home and adaptive navigation around authenticated features, and the apps tour's page half (D-278),
in both of the shell's modes: Classic, and amazing mode (D-322), the second way to show the same home, its chats and
cards, with Mercbot big above his chat, places drawn as rooms, tappable things, one menu and cards in the chat, which a
copy built on Mercbot extends through its own seams (`amazingPocket`, `amazingSetup`, `amazingSetupCards`).
Its code is the browser's: it reads and changes the data below only through its owners' routes.

### Source

- Directory `src/components`

### Program

- `genesis/program/application/home.md`
- `genesis/program/application/shell-navigation.md`
- `genesis/program/application/apps-tour.md`
- `genesis/program/application/amazing-mode.md`

### Data owned

- Nothing.

### Data used

- Table `database` `default` `users`
- Table `database` `default` `workspaces`
- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_people`
- Table `database` `default` `chat_invites`
- Table `database` `default` `workspace_invites`
- Table `database` `default` `messages`
- Table `database` `default` `conversation_sections`
- Table `database` `default` `bot_routines`
- Table `database` `default` `home_plugins`
- Table `database` `default` `plugin_accounts`
- Table `database` `default` `user_skills`
- Table `database` `default` `bot_policies`
- Table `database` `default` `approval_rules`
- Table `database` `default` `apps`
- Table `database` `default` `home_app_pins`
- Table `database` `default` `person_tours`

## `accounts` Accounts and authentication

Owns local authentication and self-service profiles through installed JSKIT packages, with their tables: the local
accounts, sessions and sign-in facts of JSKIT's auth-provider-local-db-core (`auth_local_*`, the connection tickets a
page's event streams and websocket open with among them, kept in PostgreSQL so a ticket one server gave opens on any
other, once, D-15, D-280) and
users-core's `users` and `user_settings`. Its directory also holds the app's route pages (`src/pages`): thin files that
put the screens of `src/components` at their addresses (a home, its apps and files, account, help, templates and public
pages).

### Source

- Directory `src/pages`

### Program

- `genesis/program/accounts/settings.md`

### Data owned

- Table `database` `default` `auth_local_users`
- Table `database` `default` `auth_local_sessions`
- Table `database` `default` `auth_local_recovery`
- Table `database` `default` `auth_local_identities`
- Table `database` `default` `auth_local_oauth_attempts`
- Table `database` `default` `auth_local_registrations`
- Table `database` `default` `auth_local_second_factors`
- Table `database` `default` `auth_local_sign_in_failures`
- Table `database` `default` `auth_local_used_passes`
- Table `database` `default` `auth_local_connection_tickets`
- Table `database` `default` `users`
- Table `database` `default` `user_settings`

### Data used

- Nothing.

## `bots` Bots and chats

Owns a home's bots, members of the home as its people are, and its chats (D-112): Public and Private chats of any of
its people and bots, each person's own place in them (read point, pin, section, hidden, muted), the direct chat a
bot's Message opens, the home's everyone chat and an app's chat with its Builder, and the one reading rule every
route and every bot turn reads through (the row policies and `readable_from`). In each chat each bot has a seat
(`chat_bots`) that its reply runs, goal, to-dos, routines, requests and follow-ups hang off, and that the files,
commands, watches and app jobs of other subsystems key to; each chat has one leader bot (`conversations.lead_chat_bot_id`,
D-197) that alone uses the chat's computer and runs its routines. It owns who speaks and the turns (replies from the home's premium and economy AI, D-72,
run on the agent loop of the installed JSKIT agent packages, whose tables it owns through them), the bots' tools,
hand-offs between bots, each carrying the asked bot's earlier hand-offs from the same chat and a bot brought into that
chat reading from its first one (D-291), the sidebar's People and Bots and each member's card, Library and archive, bot templates and teams (D-98, D-105), what a bot knows (D-107), what
each bot remembers of the home's public chats (its rooms memory), the home's common knowledge (D-113, D-119) and
each bot's own notes, the chat it learned each in's (D-305), routines run as their maker, the home's list of its recurring tasks (every routine and watch in the
chats a person can open and every app's job, with what each cost, D-132), the scripted welcome chat, and the start
every home's bots send the same way, which it keeps warm in the providers' prompt caches through the account's meter
(D-274, off unless a copy turns it on), Mercbot as the person's assistant in their own turn (one `manage` tool for
the changes they ask of the app, to which a copy may add actions, `mercbot.added-actions`, with `help_search` and
`suggest_replies`), and the room an invitation into the home brings its person into (`chat_invites`, beside JSKIT's
`workspace_invites`, in a copy that turns invitations on). Its records (`mercbot.bots.records`) are how the other
subsystems read chats, seats and bots.

### Source

- Directory `packages/bots`

### Program

- `genesis/program/bots/chats.md`
- `genesis/program/bots/turns.md`
- `genesis/program/bots/bot-tools.md`
- `genesis/program/bots/team.md`
- `genesis/program/bots/onboarding.md`
- `genesis/program/bots/routines.md`
- `genesis/program/bots/app-tools.md`
- `genesis/program/bots/templates.md`
- `genesis/program/bots/agent-loop.md`
- `genesis/program/bots/knowledge.md`
- `genesis/program/bots/app-connected.md`

### Data owned

- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_people`
- Table `database` `default` `person_blocks`
- Table `database` `default` `chat_bots`
- Table `database` `default` `messages`
- Table `database` `default` `conversation_sections`
- Table `database` `default` `bot_routines`
- Table `database` `default` `bot_requests`
- Table `database` `default` `bot_policies`
- Table `database` `default` `approval_rules`
- Table `database` `default` `bot_knowledge`
- Table `database` `default` `bot_knowledge_parts`
- Table `database` `default` `bot_notes`
- Table `database` `default` `rooms_memories`
- Table `database` `default` `rooms_memory_queue`
- Table `database` `default` `push_queue`
- Table `database` `default` `common_knowledge`
- Table `database` `default` `bot_github_repos`
- Table `database` `default` `home_templates`
- Table `database` `default` `home_template_changes`
- Table `database` `default` `connect_follow_ups`
- Table `database` `default` `agent_runs`
- Table `database` `default` `agent_goals`
- Table `database` `default` `agent_summaries`
- Table `database` `default` `agent_summary_queue`
- Table `database` `default` `agent_commands`
- Table `database` `default` `bot_thoughts`
- Table `database` `default` `chat_invites`

### Data used

- Table `database` `default` `users`
- Table `database` `default` `workspaces`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `workspace_invites`
- Table `database` `default` `home_tones`
- Table `database` `default` `apps`
- Table `database` `default` `app_settings`
- Table `database` `default` `app_jobs`
- Table `database` `default` `app_watches`
- Table `database` `default` `plugin_accounts`
- Table `database` `default` `plugin_actions_off`
- Table `database` `default` `user_skills`
- Table `database` `default` `connector_apps`
- Table `database` `default` `chat_computers`
- Table `database` `default` `page_versions`
- Table `database` `default` `shell_runs`
- Table `database` `default` `usage_events`
- Table `database` `default` `vault_items`
- Table `database` `default` `vault_fingerprints`
- Table `database` `default` `file_storage`
- Table `database` `default` `push_devices`
- Table `database` `default` `push_settings`
- Table `database` `default` `person_countries`

## `integrations` Connect accounts and skills

Owns the plugin catalogue (the app's `plugins/<id>/plugin.json` folders), which apps each home has added and their
accounts (the home's, used by everyone and every bot in it in any chat, D-111), the home's Tools switches, each
person's private skills and the apps they asked for (Request), connected accounts' tokens, a copy's side of the bridge
between copies of Mercbot (D-31), and the general connector to apps that host their own connection point (D-34),
with an address per account, held event streams and what a person asked to be told of through them (D-265), and a key
instead of a sign-in for an app that acts as its users: a person's own key, used only on their own turns, or the
home's, which its owners and admins add and which names the person whose turn it is (D-288, D-290), the
typed credentials of Email, CalDAV, CardDAV and calendar-feed accounts (D-257 to D-260), and the tries of a typed
password, counted for every server (`credential_tests`, each row an account's and its person's, a Test or a save): each
account's Tests, and each person's saves and Tests together across all their accounts and homes (D-257, amended
2026-12-06). An account that goes (removed, disconnected, its person leaving the home or deleting their account) is
withdrawn at its provider, a key the provider refused or didn't answer kept sealed and tried again every hour for a
week (`plugin_revocations`), and its home's calendars and address books linked through it are forgotten (D-315).

### Source

- Directory `packages/integrations`

### Program

- `genesis/program/integrations/connect-apps.md`

### Data owned

- Table `database` `default` `plugin_actions_off`
- Table `database` `default` `home_plugins`
- Table `database` `default` `plugin_accounts`
- Table `database` `default` `plugin_account_people`
- Table `database` `default` `plugin_account_feeds`
- Table `database` `default` `plugin_account_turns`
- Table `database` `default` `user_skills`
- Table `database` `default` `app_interest`
- Table `database` `default` `oauth_states`
- Table `database` `default` `bridge_link`
- Table `database` `default` `connector_apps`
- Table `database` `default` `connector_watches`
- Table `database` `default` `credential_tests`
- Table `database` `default` `plugin_revocations`

### Data used

- Table `database` `default` `users`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `workspaces`

## `computer` Bot computers

Owns each chat's computer (D-197: one per chat, keyed by the chat, run by the chat's leader bot, used by everyone who
can open the chat, D16: taken over and handed back): Chrome and the Craft apps in a gVisor desktop sandbox on its own
Xvfb display, with internet only through Mercbot's gateway (D-49), the live screen stream, the person's input during takeover, the
screenshots the bot takes, its coding runs, each in a gVisor sandbox of its own (D-77), how each start goes (`computer_starts`:
its phases, cold or warm, how it ended, the one start under way across servers and Retry taken once, D-280), whether a
person turned it off from the app (`chat_computers.off_by`, `off_at`: nothing wakes it by itself until someone turns it
on or its bot works on it), which server runs each computer (D-15),
or the one a copy built on Mercbot chooses (`mercbot.computer-placement`, D-85), and who hears when computers run out of room
(`mercbot.computer-events`, D-88).

### Source

- Directory `packages/computer`

### Program

- `genesis/program/computer/bot-computer.md`

### Data owned

- Table `database` `default` `chat_computers`
- Table `database` `default` `mercbot_servers`
- Table `database` `default` `mercbot_settings`
- Table `database` `default` `chat_computer_tickets`
- Table `database` `default` `computer_starts`
- Table `database` `default` `chat_browser_state`

### Data used

- Table `database` `default` `users`
- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_people`
- Table `database` `default` `chat_bots`
- Table `database` `default` `messages`
- Table `database` `default` `usage_events`

## `files` Bots' files and office apps

Owns the folders bots keep files in (each chat's folder, each bot's own folder in all its chats and the home's
shared folder, D-112; in a Private chat a bot only reads the wider two unless a person widens the place, D13), the
file browsers, the pages bots
write and their sealed viewer (D-74), the sandboxed office apps bots make files with, the bots' command line in gVisor and its toolbox (on the internet only through Mercbot's gateway, D-126, within limits
per command, bot and home kept by day and minute, D-127), and the
routes that show, send and change those files (D-20, D-21, D-47), and where each home keeps them: on Mercbot, in its own
WebDAV storage or in a connected Google Drive account, through `mercbot.integrations` (D-26, D-80), moving every file
when a home chooses another place, and answering whose own Drive holds them (`storage.heldInTheirDrive`), which a copy
that removes people from homes asks first, and the pictures and videos a copy built on Mercbot checks (D-90): uploads and
profile pictures before they're kept, the screenshots a bot's reply shows and the files it saves afterwards, from
`media_checks`, removing later a file such a copy's own review judges (`files.media.remove`), and a folder
of such a copy's own (`store.privateFolder`). It keeps each home's Database files (`/files/db`, D-130), the files and
pictures of the apps' records: read-only to people, bots and their commands and computers, and written only for the
apps' data gate. Mercbot's own files are kept in an S3 bucket when one is configured, each
sealed, with the files key sealed in the bucket's `.mercbot-files` record (D-91); each server works on a copy in its
files folder.

### Source

- Directory `packages/files`

### Program

- `genesis/program/files/files.md`
- `genesis/program/files/pages.md`
- `genesis/program/files/shell.md`

### Data owned

- Table `database` `default` `file_storage`
- Table `database` `default` `files_keys`
- Table `database` `default` `internet_days`
- Table `database` `default` `internet_minutes`
- Table `database` `default` `media_checks`
- Table `database` `default` `page_versions`
- Table `database` `default` `shell_runs`

### Data used

- Table `database` `default` `users`
- Table `database` `default` `bots`
- Table `database` `default` `workspaces`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_people`
- Table `database` `default` `chat_bots`
- Table `database` `default` `messages`
- Table `database` `default` `plugin_accounts`
- Table `database` `default` `usage_events`

## `websites` A home's own website

Owns publishing pages to the person's own website (D-84): the home's website (a folder a web server already serves,
or S3-compatible storage, and its address), sealed with the vault key, the copies of pages put there, taken away and
following their pages through `mercbot.files`, and the Settings section and Share row that show them. One package and
one client registration, so a composition can leave the whole feature out.

### Source

- Directory `packages/websites`

### Program

- `genesis/program/websites/websites.md`

### Data owned

- Table `database` `default` `home_websites`
- Table `database` `default` `page_publications`

### Data used

- Table `database` `default` `workspaces`
- Table `database` `default` `bots`

## `single-user` A person's own copy

Owns D-81's single-user copy: the key, the gate in front of every request and websocket, signing the one person in,
and naming them as who runs the copy (`mercbot.copy-runners`). Its Program also explains `scripts/mercbot`, the command that runs the copy on a person's own computer, whose
source is in `operations`' directory.

### Source

- Directory `packages/single-user`

### Program

- `genesis/program/single-user/single-user.md`

### Data owned

- Nothing.

### Data used

- Table `database` `default` `auth_local_users`
- Table `database` `default` `auth_local_sessions`
- Table `database` `default` `users`

## `notices` Notices between servers

Owns the news that travels between Mercbot servers through PostgreSQL `NOTIFY`,
so open pages on any server hear about changes made on another (D-15).

### Source

- Directory `packages/notices`

### Program

- `genesis/program/notices/notices.md`

### Data owned

- Nothing.

### Data used

- Nothing.

## `account` Account menu services

Owns usage (every AI call, picture, computer's time and command, D-73, with what each AI call cost as its provider
reported it, else unknown and counted apart, never as $0: Mercbot keeps no price list, D-272),
what each recurring task (a routine's or a watch's runs) used and cost per day, with its runs (`usage_tasks_daily`,
D-132), the meter around that work and the recorder that counts it, which a copy built on Mercbot may replace
(`mercbot.usage-recorder`), what the bots' warm-up of the providers' prompt caches reads and claims (the latest real
call that sent the shared start, `usage_events.shared_start`, and each provider's turn in `usage_jobs`, D-274), a picture request's output limit at its size
(`providers/pictureLimit.js`), the spending reports (D-76), the archive of old usage, Mercbot's three kinds of AI and
their providers (D-16, D-72), who runs this copy (whom `mercbot.copy-runners` names: Mercbot's one person, or a copy built on Mercbot's
own), the server's role (web or computers, D-131), the Vault (D-17, D-263: the home's password and secret manager, which its owners and admins change and everyone in it sees, the bots reading it only through this feature's `mercbot.account`; D-264: each home's own key, locked by a copy's keeper, `mercbot.vault-keeper`, else OpenBao when its settings are given, D-285, else Mercbot's own under `MERCBOT_VAULT_KEY`), people's notifications on their devices and Mercbot as an installed app (D-133; since D-262 sent and kept by JSKIT's push-core and push-web, whose `push_devices`, `push_settings` and `push_pauses` (when each kind of sender may send again after its push service said to slow down) they are, owned here through push-core, with the keys made here from `MERCBOT_PUSH_SECRET`, `pushKeys.js`, and Mercbot's own screens on push-core's routes), the phone app's live updates through JSKIT's mobile-live-updates-core (D-261), whose `mobile_bundles` and `mobile_bundle_channels` they are, owned here through it, the check a copy built on Mercbot may make of every picture and video (`mercbot.media-check`, its
guard and the sniffer of what a file is, D-90; the Vault's photos are checked here), the account menu, About and help
pages that show them,
and Settings' sections, the account menu, Settings → General and help, to which a copy built on Mercbot may add
its own or, for a Settings section, put one in the place of Mercbot's (extensions.js), and the guided tours each person
sees once (D-278: the apps tour, what's new for everyone there when it came, the welcome one for anyone after once
their welcome chat is over, `person_tours`, by the tours feature, `mercbot.account.tours`), and each person's own
country (`person_countries`, by the country feature, `mercbot.account.countries`: one of the world's countries with
its usual currency, `shared/countries.js`, set by the person alone, which every bot's turn reads to lean local, and
whose saves a copy built on Mercbot may follow in their transaction, `mercbot.country-chosen`).

### Source

- Directory `packages/account`

### Program

- `genesis/program/account/account-menu.md`
- `genesis/program/account/notifications.md`
- `genesis/program/account/tours.md`
- `genesis/program/account/country.md`

### Data owned

- Table `database` `default` `usage_events`
- Table `database` `default` `usage_daily`
- Table `database` `default` `usage_monthly`
- Table `database` `default` `usage_tasks_daily`
- Table `database` `default` `computer_days`
- Table `database` `default` `usage_jobs`
- Table `database` `default` `vault_items`
- Table `database` `default` `vault_home_keys`
- Table `database` `default` `vault_fingerprints`
- Table `database` `default` `person_tours`
- Table `database` `default` `person_countries`
- Table `database` `default` `push_devices`
- Table `database` `default` `push_settings`
- Table `database` `default` `push_pauses`
- Table `database` `default` `mobile_bundles`
- Table `database` `default` `mobile_bundle_channels`

### Data used

- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `users`
- Table `database` `default` `workspaces`
- Table `database` `default` `workspace_memberships`

## `operations` Runtime operations

Owns startup, health checks, and preparation of the application's database, and the configuration that keeps
JSKIT's local accounts for a copy built on Mercbot while Mercbot's one person needs none
(`config/public.js`, `server/lib/runtimeEnv.js`). The server it composes owns two of JSKIT's infrastructure tables, which
JSKIT's packages create and keep outside resources and no Mercbot feature reads: database-runtime's `http_rate_limits`
(the routes' rate-limit counts, shared by every server) and realtime's `realtime_deliveries` (each realtime event on its
way to the other servers, D-15). Its directory also holds the developers' scripts, among them the agent evaluations
(`scripts/agent-evals-ours.mjs`), which make and clear a disposable home, bot and chat with direct queries, and read
its chats and whether its bots are still at work, on a database copy of their own (`scripts/agentEvalDatabase.mjs`),
each case's setup given only PATH, HOME and LANG (`scripts/agentEvalCase.mjs`), with the app's own server for a
Builder's look, whose people sign up with their country already given (`scripts/agentEvalServer.mjs`).

### Source

- Directory `.`

### Program

- `genesis/program/operations/runtime.md`
- `genesis/program/authentication/accounts.md`

### Data owned

- Table `database` `default` `http_rate_limits`
- Table `database` `default` `realtime_deliveries`

### Data used

- Table `database` `default` `auth_local_users`
- Table `database` `default` `auth_local_sessions`
- Table `database` `default` `auth_local_recovery`
- Table `database` `default` `users`
- Table `database` `default` `user_settings`
- Table `database` `default` `workspaces`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `workspace_settings`
- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_bots`
- Table `database` `default` `messages`
- Table `database` `default` `agent_runs`
- Table `database` `default` `agent_goals`
- Table `database` `default` `person_countries`

## `homes` Homes

Owns homes (D-36): the JSKIT workspaces every bot, file and computer belongs to, their memberships and roles, the
first home's name, the home's tone (D-276), which its owners choose and every bot's chat turn reads
(`mercbot.homes.tones`), and what a home gets as it's made: Mercbot gives JSKIT's one workspace-created participant,
whose steps, run in the making's transaction, each feature (the apps: the home's currency, its owner's) and a copy built
on Mercbot add through `mercbot.home-created` (`homeCreated.js`). Nobody is invited into a home here: invitations are off, and a copy built on Mercbot turns them on
in `config/extensions.js`. Other subsystems scope their routes to `/api/w/<home>/` and store the home's id on
their rows.

### Source

- Directory `packages/homes`

### Program

- `genesis/program/homes/homes.md`

### Data owned

- Table `database` `default` `workspaces`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `workspace_settings`
- Table `database` `default` `workspace_invites`
- Table `database` `default` `home_tones`

### Data used

- Table `database` `default` `users`

## `apps` Apps

Owns each home's mini-apps (D-35): the tables and fields its Builder bot makes, the records
everyone and every bot shares, the audit of every change, the app definitions with their drafts
and versions, the screens that run them, bots' watches and the tasks they queue for bots, and
public screens and the visitor access that fences them, who may use what (with private tables, D-138), how apps look,
templates, scripts with the web addresses they may call (saved into an app's draft, D-139), what an app sends by
itself (D-137), and the shared tables' catalog every home builds on, with the Contacts, To-dos and Calendar apps each home
starts with (D-130, D-277), and the home's one ordered list of pinned apps, the same for everyone in it (`home_app_pins`, D-35
amended 2026-12-07; `app_pins`, each person's own pins before, is kept as it was and read by nothing). A home's owners
and admins can propose one of its published apps to the BotApps repository: its design only, written as a ready-made
app's file and checked as the repository checks it, filed by a copy's `mercbot.app-proposals` provider or else posted by
Mercbot's own sender to the BotApps proposals service at mercbot.ai (only in production), with the link kept in the app's Activity (D-300).
Records are stored with json-rest-api's AnyAPI, one tenant per home; people and bots put a record away, never delete it
(a practice copy's records go with the copy). A home that goes takes every record of its tenants with it (`homePurge.js`, D-314), and a connected account that goes
takes the calendars and address books linked through it, with what they kept (`accountLayers.js`, asked by the
integrations subsystem, D-315). `app_catalogues` and
`app_catalogue_claims` are retired (D-221): no code reads or writes them, and they stay until a later release's migration
drops them. A record's files and pictures are set only through its data gate, which has the files
subsystem write them to the home's Database files.

### Source

- Directory `packages/apps`

### Program

- `genesis/program/apps/data.md`
- `genesis/program/apps/apps.md`
- `genesis/program/apps/screens.md`
- `genesis/program/apps/automation.md`
- `genesis/program/apps/public.md`
- `genesis/program/apps/permissions.md`
- `genesis/program/apps/themes.md`
- `genesis/program/apps/templates.md`
- `genesis/program/apps/scripts.md`
- `genesis/program/apps/views.md`
- `genesis/program/apps/practice.md`
- `genesis/program/apps/connected.md`
- `genesis/program/apps/sending.md`
- `genesis/program/apps/layers.md`

### Data owned

- Table `database` `default` `app_settings`
- Table `database` `default` `app_tables`
- Table `database` `default` `app_fields`
- Table `database` `default` `apps`
- Table `database` `default` `app_versions`
- Table `database` `default` `app_pins`
- Table `database` `default` `home_app_pins`
- Table `database` `default` `audit_events`
- Table `database` `default` `app_watches`
- Table `database` `default` `app_jobs`
- Table `database` `default` `app_themes`
- Table `database` `default` `app_scripts`
- Table `database` `default` `app_script_runs`
- Table `database` `default` `app_script_rounds`
- Table `database` `default` `app_web_access`
- Table `database` `default` `app_practices`
- Table `database` `default` `app_connected_confirms`
- Table `database` `default` `app_send_counts`
- Table `database` `default` `app_webhooks`
- Table `database` `default` `app_webhook_calls`
- Table `database` `default` `app_catalogues`
- Table `database` `default` `app_catalogue_claims`
- Table `database` `default` `layer_links`
- Table `database` `default` `layer_homes`
- Table `database` `default` `any_records`
- Table `database` `default` `any_links`
- Table `database` `default` `any_resource_configs`
- Table `database` `default` `any_field_configs`
- Table `database` `default` `any_relationship_configs`
- Table `database` `default` `any_unique_keys`
- Table `database` `default` `any_moved_slots`
- Table `database` `default` `app_sequences`
- Table `database` `default` `app_reminders`

### Data used

- Table `database` `default` `workspaces`
- Table `database` `default` `users`
- Table `database` `default` `bots`
- Table `database` `default` `conversations`
- Table `database` `default` `chat_people`
- Table `database` `default` `chat_bots`
- Table `database` `default` `messages`
- Table `database` `default` `workspace_memberships`
- Table `database` `default` `user_settings`
