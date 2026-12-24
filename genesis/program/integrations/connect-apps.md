# Connect accounts and skills

Lists the integrations Mercbot offers, lets the people of a home add or remove them and
the home's accounts, and keeps the private skills their bots have made.

## Sources

- Main: `packages/integrations/src/server/IntegrationsFeature.js`
- `packages/integrations/src/server/integrationsService.js`
- `packages/integrations/src/server/registerRoutes.js`
- `packages/integrations/src/server/signInPage.js`
- `packages/integrations/src/server/types.js`
- `packages/integrations/src/server/catalogue.js`
- `packages/integrations/src/server/connections.js`
- `packages/integrations/src/server/githubApp.js`
- `packages/integrations/src/server/githubAccess.js`
- `packages/integrations/src/server/sealedAt.js`
- `packages/integrations/src/server/signInBinding.js`
- `packages/integrations/src/server/hubLink.js`
- `packages/integrations/src/server/oauth.js`
- `packages/integrations/src/server/connector.js`
- `packages/integrations/src/server/connectorAccounts.js`
- `packages/integrations/src/server/connectorAppsRepository.js`
- `packages/integrations/src/server/connectorStreams.js`
- `packages/integrations/src/server/connectorWatches.js`
- `packages/integrations/src/server/tokenRenewal.js`
- `packages/integrations/src/server/unlinking.js`
- `packages/integrations/src/server/departures.js`
- `packages/integrations/src/server/accountDeleting.js`
- `packages/integrations/src/server/revocations.js`
- `packages/apps/src/server/accountLayers.js`
- `packages/integrations/package.json`
- `plugins/README.md`
- `plugins/coming-soon.json`
- `migrations/20261113120000_baseline.cjs`
- `migrations/20270212120000_plugin_revocations.cjs`
- `src/components/mercbot/MercbotAppsModal.vue`
- `src/components/mercbot/MercbotAppsModal.css`
- `src/components/mercbot/MercbotAppsModalDetail.css`
- `src/components/mercbot/MercbotGithubRepoPick.vue`
- `src/components/mercbot/useAppAccounts.js`
- `src/components/mercbot/usePrivateSkill.js`
- `src/components/mercbot/appsCatalogue.js`
- `src/components/mercbot/useSignInWatch.js`
- `src/components/mercbot/useConnectApps.js`
- `src/components/mercbot/MercbotConnectExplainer.vue`
- `src/components/mercbot/MercbotAddAccount.vue`
- `src/components/mercbot/signInReturn.js`
- `src/components/mercbot/pluginsApi.js`
- `src/pages/account/connect.vue`
- `src/components/mercbot/MercbotSettingsLink.vue`
- `packages/integrations/src/server/accounts.js`
- `packages/integrations/src/server/credentials.js`
- `packages/integrations/src/server/sednaCredentials.js`
- `packages/integrations/src/server/emailCredentials.js`
- `packages/integrations/src/server/davCredentials.js`
- `packages/integrations/src/server/icsCredentials.js`
- `packages/integrations/src/server/mcpKeyCredentials.js`
- `packages/integrations/src/server/feedPositions.js`
- `packages/account/src/server/mailServers.js`
- `src/components/mercbot/MercbotSetupGuideDialog.vue`
- `packages/integrations/src/server/appPeople.js`
- `packages/integrations/src/server/homePeopleRepository.js`
- `packages/integrations/src/server/tableResources.js`
- `migrations/20261119150000_plugin_account_people.cjs`
- `migrations/20261120020000_sign_in_binding.cjs`
- `src/components/mercbot/MercbotCredentialsForm.vue`
- `src/components/mercbot/MercbotAppPeople.vue`
- `src/components/mercbot/MercbotCredentials.css`
- `plugins/sedna/plugin.json`
- `plugins/sedna/skill.md`
- `migrations/20261119181000_one_unlabelled_home_account.cjs`
- `migrations/20261121225000_unlabelled_home_accounts_of_home_apps.cjs`
- `migrations/20261121230000_accounts_belong_to_homes.cjs`
- `plugins/calendly/plugin.json`
- `plugins/notion/plugin.json`
- `plugins/todoist/plugin.json`
- `packages/integrations/src/server/appRequests.js`
- `migrations/20261119220000_request_pace.cjs`
- `src/components/mercbot/MercbotRequestPace.vue`
- `src/components/mercbot/MercbotPluginLogo.vue`
- `plugins/vibe64/plugin.json`
- `plugins/vibe64/skill.md`
- `plugins/email/plugin.json`
- `plugins/caldav/plugin.json`
- `plugins/carddav/plugin.json`
- `plugins/ics-feed/plugin.json`
- `migrations/20270105120000_connector_addresses_and_streams.cjs`
- `migrations/20270106120000_credential_tests.cjs`
- `migrations/20270109130000_credential_tries_person.cjs`
- `migrations/20270110140000_plugin_accounts_address_index.cjs`
- `migrations/20261224120000_plugin_account_feeds.cjs`
- `migrations/20270217120000_plugin_accounts_only_connector_writes.cjs`

## Public contract

The catalogue is read at startup (`catalogue.js` `loadCatalogue`) from `plugins/<id>/plugin.json`, one folder per app
built, and `plugins/coming-soon.json`, the rest of the owner's list (`docs/apps.md`, D-33) in its order: each line an
app's `id`, `name`, one or two `categories` (the groups Connect accounts shows), `description`, tile `color`, `icon` (one of
`appsCatalogue.js`'s `TILE_GLYPHS`, the glyph `MercbotPluginLogo.vue` draws), `logo` (a Simple Icons mark, or null), the list's `tier` (read by nothing else)
and `rank`. Such a line is an app that's coming (`soon`, availability "Coming
soon", "Not connected yet: the connection is being prepared"), and so is a folder whose app has no sign-in yet (`soon`,
availability "Coming soon"); a folder of the same id takes its line's place
(`tests/server/comingSoonList.test.js`; each tile's glyph, mark colour and rank: `tests/server/catalogueTiles.test.js`).
An app lists a skill ("What your bots learn", the Installed row's count) only when its guide (`skill.md`) teaches it
(`catalogueTiles.test.js`).

**Connect accounts belongs to the current home** (D-111). Its routes are under `/api/w/:workspaceSlug`
(written `…` below), and JSKIT supplies the person's rights in that home.

**Every account is its home's** (D-111). `plugin_accounts.workspace_id` is required, and every read is scoped to the
call's home (`accounts.reachable`, which refuses a system context): everyone in the home, and every bot there, reaches
every account of it, in any chat. `user_id` is who added it. The apps on the home's list are `home_plugins` (home, app,
who added it, when; unique per home and app). The person's own parts stay theirs: private skills and the app interest
noted by Ask for it. The Tools switches (`plugin_actions_off`) are the home's, as its accounts are. An app connected
with the home's API credentials, such as Sedna, is used in any chat as the person who asked (D-93, D15, R4,
`packages/bots/src/server/accountTools.js`).

**Routes:**
- `GET …/plugins`: the catalogue with each plugin's `installed` (on the home's list) and `canRemove`, and the home's
  accounts, each with `addedBy` (the adder's name, as chats name people), `addedByYou`, `canChange` and
  `onlyConnectorWrites` (below). Private skills
  and `managesHome` come with it. `?installed=1` answers the installed apps alone, without skills (the composer's @ and
  the search palette). `?state=1`, on it and on every change below that answers the list, answers only the home's part
  (`homePart`: the apps with something of the home's) and the catalogue's version, `catalogue`; the page reads the
  catalogue itself once, from `GET /api/plugins/catalogue?v=<catalogue>` (public, kept by the browser until a release
  names another), and puts the two together (`pluginsApi.js`): every other app is as the catalogue has it, not
  installed, with no accounts, every action on and not wanted. Connect accounts, the Apps modal and the connect page read
  it so: about 2 KB an open and a change instead of the whole list's 281 KB. Only this read carries the person's
  private skills: every change below answers the list as it then stands without them, reading none
  (`integrations.changed`), and the page keeps the skills from its own read.
- `POST …/plugins/:pluginId/install` (**Add to this home**, **Add** in the catalogue): puts the app on the home's list
  (`home_plugins`, as added by the person; a second add finds the first) and makes no account, except for an app whose
  API credentials are the home's (its one home account, below). It never signs in: the client then opens the Add
  account step (D-110).
- `DELETE …/plugins/:pluginId` (**Remove from this home**): withdraws every account of the app in the home
  (`connections.withdraw`), then deletes them and the app's row. Allowed for the home's owners and admins, and for the
  person who added the app while every account of it is one they added (`mayRemoveApp`); else 403
  `integrations_home_app_remove_forbidden` ("Only the home's owners and admins can remove <app> from the home while it
  has accounts someone else added.").
- `POST …/plugins/:pluginId/accounts {name}`: adds an account of the home, added by the person, its label optional
  (empty, it's shown by its address), puts the app on the home's list too, and returns its `accountId`. Anyone in the
  home may, except for an app whose API credentials are the home's (403 `integrations_home_app_forbidden`).
- `GET …/plugin-accounts/:accountId`: one account as the list shows it, after finishing its
  sign-in through the hub when there is one; 404 for an account of another home.
- `PATCH …/plugin-accounts/:accountId`: changes an account's label (the rename field "Account label"; an empty one is 400 "Give the account a label, such as work or family.", as adding one that needs it). Who may change it is checked first: someone else's account is 403 `integrations_account_manage_forbidden`, another home's 404 `integrations_account_not_found`, before the label is read (`integrationsService.js` `renameAccount`).
- `DELETE …/plugin-accounts/:accountId` (the line's bin): any account the person may change, connected or not, the
  first or only one included. It withdraws the sign-in first (`connections.withdraw`: the app's own revocation where it
  offers one, and the hub of a borrowed one), then deletes; a Sedna account's people matches go with it. The app stays on
  the home's list. A Google sign-in made with this copy's own app is revoked at Google
  (`https://oauth2.googleapis.com/revoke`, its long-lived key, `oauth.js`), for a removal, a departure, a disconnect
  and a deleted account alike; the removal goes ahead whatever Google answers, and a revocation Google refused or
  didn't answer is kept to be tried again (below). Before that, the home forgets what its calendars and address books
  kept through the account (below).
- `PATCH …/skills/:skillId` and `DELETE …/skills/:skillId`: a private skill is its person's in
  the home it's open in (D-112), so another home's skill of theirs answers 404 there, as a deleted one does (404
  `integrations_skill_not_found`, "That skill isn't there any more: it was deleted, perhaps in another tab.") (`tests/server/skillRoutes.integration.test.js`).
- `PUT …/plugin-accounts/:accountId/pace {pace}`: the account's Request pace, `gentle`, `normal` or `fast` (400
  otherwise), answering the list.
- `PUT …/plugin-accounts/:accountId/only-connector-writes {onlyConnectorWrites}`: the account's "Only I can send or
  change things with this account" (D-319, `plugin_accounts.only_connector_writes`, off by default), answering the
  list. Only the person who added it may set it, never the home's owners and admins for them: anyone else gets 403
  `integrations_account_connector_only` ("Only the person who connected this account can turn this on or off."),
  another home's account 404 `integrations_account_not_found`, both before the value is read; then anything but true or
  false is 400 `integrations_account_connector_only_invalid` ("Choose on or off."). `accounts.chooseOnlyConnectorWrites`,
  which the route calls directly; `tests/server/onlyConnectorWrites.integration.test.js`.
- Where it is kept: with the switch on, a send or change through the account is only for its connector. Anyone else's
  (their bots, a draft card's Send, an app's button they press, a bot's `app_call`, a linked calendar's write-through
  of their change, an app's job that doesn't run as the connector, a public form) is refused before anything is sent,
  changed or asked on a card, in one sentence: "Sam keeps Gmail sam@example.com for themselves: only they can send or
  change things with it. Reading it is fine."; linking its calendar to an app's layer is the connector's alone too.
  Searching and reading it stay everyone's. The bots decide it where a tool picks its account (`connectedApps.js`
  `connectedAccounts` with `changes`, `keptByConnector`; `appMessages.js` for an app's email); `bots/bot-tools.md`,
  `apps/connected.md` and `apps/layers.md` say how each path takes it (`tests/server/onlyConnectorWrites.test.js`).
- Changing an account (rename, sign in, remove, its pace; not its "Only I can send or change things", above) is for
  the person who added it and the home's owners and admins (`workspace.settings.update`), `accounts.mayChange`; anyone
  else gets 403 `integrations_account_manage_forbidden` ("Only the person who added this account and the home's owners and admins
  can change it."). There is no route that moves an account between a person and a home (D-110's `PUT
  …/plugin-accounts/:accountId/home` is gone: 404).

**Signing in** (D-110). In Connect accounts one control starts a sign-in: the Add account step's **Sign in with <Google,
Microsoft, GitHub or the app>**, or a line's own Sign in again (hidden while the step is open). Nothing else does.
- Sign-in opens `/account/connect?plugin=<id>&home=<slug>&account=<id>`: on a computer in a popup window
  (`noopener`); on a phone's width (`signInInThisTab`, under 600 px) in the same tab, through the router (so the
  browser's Back from the provider comes back to Mercbot), which first leaves its way back
  (`mercbot-sign-in-back`, the page with `?connect=<id>`, or for one from a bot's connect card that card's chat,
  `?chat=<id>`, or from an app's chat the app's page with `?chat=1`, which opens its chat) in session storage. An app
  kept open in a frame of the home's page hands the sign-in's address to the page around it, which takes the tab.
- That page starts at once only the sign-in this browser's Mercbot asked for a moment ago: `openSignIn` notes its app,
  home and account in local storage, which the sign-in's window shares (`signInReturn.js` `rememberSignInAsked`), and
  the page takes the note once, within two minutes (`takeSignInAsked`). Any other address of it (a link someone sent,
  another member's account in a home both are in, or Try again) waits on "Connect <app> account <name> in the home
  “<home>”? Continue only if you started this sign-in yourself." with Cancel (back where the sign-in began) and
  Continue, and starts nothing before Continue (D-97 amended 2026-12-23).
- That page leaves its own address (`mercbot-sign-in-again`) for Try again, asks `POST …/plugin-accounts/:accountId/connect`
  for the provider's consent screen and goes there. Each provider shows its account chooser (Google
  `prompt=select_account consent`, Microsoft and GitHub `select_account`), with the account's address suggested when it
  has one (`login_hint`, GitHub's `login`).
- Signing a line in again keeps it the same account: `finishSignIn` (and the hub path's `syncPending`) refuses an
  address other than the one it has, compared without case, with 409 `integrations_sign_in_different_account`: "This
  <app> account is <address>, but you signed in as <other>, so nothing changed. To connect <other>, use + Add
  account.", leaving it as it was.
- There is no disconnecting that keeps an account: the bin removes it. Whoever runs the copy still disconnects any
  account (`acrossHomes.disconnect`, below).
- The shell answers sign-in windows on the `BroadcastChannel` "mercbot-sign-in" (`listenForSignIns`), so a window that
  connected closes itself, and Connect accounts reads the account at once; it also checks it every few seconds
  (`GET …/plugin-accounts/:accountId`) until it shows as connected; for an app that lists its own actions (D-34) it then
  reads the whole list once, which brings its **Tools**. Back in the same tab, `?connect=<id>` opens Connect accounts on the
  app.

**The modal** is a dialog named by its page's heading (Connect accounts, Your accounts and skills, or the app or skill open),
opened from the sidebar's one Connect accounts entry, Skills (the search palette, Ctrl+Alt+W, the composer's "/") and
`?connect=`; it offers no templates of its own (Add bots does, D-323), and its search's results are headed Accounts.
While its list loads it shows placeholder rows in their shape; a list that didn't load says so in place (the server's
refusal, else "Your accounts and skills didn't load.") with Try again, never an empty list or a count. Each app's badge
(D-33) reads its word, Beta, Tested or Works well, with what it means on hover and as its name: on a built app's page
always, on a catalogue row only Tested and Works well (`rowBadge`, UX pass). An app that's coming has no badge (Beta
means built), and offers "Ask for it", then "Asked for". Add, Finish, Save
(credentials) and a Request pace choice are each sent once, pending with their words until the answer. Wherever a
request fails, the modal, the connect page and the parts below show the server's refusal (`accountApi.js`
`saidByServer`), else their own sentence, never the transport's.

**An app's page** shows its description, accounts, Request pace and Tools, then **What your bots learn** (its skills'
descriptions; their and its connectors' code names are in View source) and the Information table.

**Account lines** (`accountLine`, D-110). The same for every app, the first line included.
- A line reads "label · address", or the address alone; before its first sign-in, the label or "Not signed in yet".
- Who uses it, in words (`sharedWith`): "Everyone in <home>, and their bots, can read and send from <address>." for a
  mailbox (Gmail, Outlook), "… can use <address>." for any other app, then "Added by <name>." or "Added by you.".
- Its status, and, only where `canChange`, rename, the button it needs (Sign in again for a line with an address, else
  Sign in, Reconnect or Try again) and a bin, which asks "Remove it for everyone in <home>? Their bots stop using it.".
  Request pace's choices follow `canChange` too.
- **Only I can send or change things with this account** (D-319): under who uses it, the person who connected the
  account (`addedByYou`) alone has this switch (`MercbotSwitch.vue`, named with the account's title), whoever else may
  change the account; it is sent once, disabled until the answer. On, everyone else in the home, and their bots, apps'
  buttons and jobs, only read the account (the bots' and apps' tools hold them to it). Everyone else reads, while it's on,
  "Only <name> can send or change things with it." after "Added by <name>." A person's own app (D-288) and an account
  acting as each person (the home's key, D-290; the home's API credentials, D-93) don't offer it (`accountLine`
  `ownSwitch`, `onlyNote`; `tests/client/appsModalOnlyConnector.vitest.js`).
- **+ Add account** opens the Add account step (`MercbotAddAccount.vue`, `addAccountStep`): a label (optional), the
  same sentence for "the account you connect" followed by "Keep a private account in a home of your own." (`connectingWords`,
  `MercbotConnectShared.vue`, also on a bot's connect explainer and an app's credentials form; a drive's account reaches
  every file in it, so Google Drive's reads "Everyone in <home>, and their bots, can find, read and change files anywhere
  in this Drive, not just Mercbot's folder. Keep a private Drive in a home of your own." and OneDrive's the same of "this
  OneDrive" and "a private OneDrive"; `tests/client/connectSharedWords.vitest.js`), a note on what opens ("A Google window opens so you can pick the
  account.", or on a phone "Google's sign-in opens here, then brings you back."), Cancel, and **Sign in with Google**,
  never disabled for want of a label; the label field's accessible name is what it shows ("Label for the new account
  (optional)"). An app reached at each person's own address (D-265, below) asks for it first: Add with none typed says
  so in its field ("Give your Vibe64 workspace's address."), never doing nothing. A bot's connect card's **Connect**
  opens what connecting means above the same step (`MercbotConnectExplainer.vue`).
- **Remove from this home** shows only where `canRemove`, and asks first (`removeAppQuestion`): "Remove Gmail from
  <home>, with its account? Everyone's bots stop using it.".

**Someone who leaves takes their accounts** (D-111, `departures.js`). The feature listens on `runtime.events` for
JSKIT's `entity.changed` of a home's members (published after the change is saved, the removal among them) and, in a
job context in that home, reads its active members, withdraws (`connections.withdraw`) and deletes every account
someone no longer in it added, and records each in the home's Activity trail through `mercbot.apps`' `activity.record`
(actor Mercbot, via `settings`, `changes.departedAccount: { app, account, person }`; Apps' Activity reads "removed
<app> <account>, which <person> connected, as they're no longer in the home"). It reads the home as it is, so any end
of a membership is covered; a failure is logged and done at the home's next change of people. Their picks of who they
are at an app connected with the home's API credentials (`plugin_account_people`, `appPeople.js`) go first, in one
statement (`userIdNot`, their account or none), so the app's user they were isn't shown as taken, or refused, to those
who stay. The apps they added stay.
Nothing here refuses a removal: a Drive holding the home's files goes too (D-80's `storage.heldInTheirDrive` counts the
Drive accounts the person added, for a host that refuses such a removal first).

**A deleted account takes its accounts** (D-315, `accountDeleting.js`). JSKIT's `account.deleting` (users-core, once
every package agreed to the deletion, before the database deletes the person) reaches the feature's listener, which
withdraws (`connections.withdraw`) every account the person added, in any home, and every account of the homes they
own, which go with them (`accounts.goingWith`: JSKIT's homes of the person, then two reads of accounts, however many
homes), ten at a time (`AT_ONCE`), so a slow provider holds the deletion for one answer a wave, not one an account.
The database then deletes the accounts by cascade. A Google failing never refuses the deletion: its key is kept
to be tried again. JSKIT publishes no event when a home alone is deleted (`deleteWorkspace` is used only for untouched
homes, which have no accounts), so a home's accounts are withdrawn only as their owner's account goes.

**A revocation that fails is tried again** (D-315, `revocations.js`, `plugin_revocations`). A key the provider refused
or didn't answer withdrawing is kept, sealed for its row as accounts' keys are (in the transaction that keeps it, once it
has its id), with its provider, its
tries and its next try, an hour later on the database's clock. Every serving web server runs a round every hour, and
once at start (`claimsSharedWork`): it claims the due keys (`ix_plugin_revocations_due`, SKIP LOCKED, at most 500,
held for the round), tries them ten at a time, deletes the withdrawn ones, and gives the others a wait twice as long as
before, a day at most; one kept seven days ago is given up and the log says so once ("Withdrawing a Google sign-in
failed for 7 days, so it was given up; the person can take the access back in their account there."), and one the
vault key can't open any more is given up at once, the log saying so. Google's
400 `invalid_token` or `invalid_grant` (the key already withdrawn, ran out or taken back there) counts as withdrawn. A
round sends the same statements whatever the number of due keys. An app on the general connector (D-34) is still
withdrawn once, as a courtesy; one whose key the vault key can't open isn't withdrawn, the log says so, and it goes
all the same.

**A shared Google grant is withdrawn last** (D-315, decision AI). Google's revocation ends the person's whole grant to
this copy's app (every key of that Google account), so a key is withdrawn there only once no account that stays is
signed in as its address. Accounts going together (`connections.withdrawAll`: a removal, Remove from this home, a
departure, a deleted account, a disconnect) ask `revocations.grantsKept`: of those signed in as one address, only the
first asks Google, and none does while another account, in any home, holding a key of this copy's own sign-in (not the
hub's), is signed in as it, compared case-insensitively (`accounts.signedInAs`, one grouped read whatever the number).
The others' keys go here only, said nowhere. A kept key keeps its address, sealed with it, and the round drops untried
one an account is signed in as again (one more read a round). A sign-in withdrawn with no label (one a hub lent) is
checked the same way when its caller names its address (`signedInAs`), else withdrawn as before.

**An account that goes forgets its calendars and address books** (D-315, `apps.layers.forgetAccount`,
`accountLayers.js`). Before an account's sign-in is withdrawn, every calendar and address book of its home linked
through it (its provider is the account's app, `CALENDAR_PROVIDERS`/`CONTACT_PROVIDERS`, and its account the account's
address) is unlinked: a calendar's Google channel stopped as its unlink stops it, as the person who linked it, and the
link taken off the schedule (`layer_links`); and everything the home kept from it is deleted for good, not put away, a
page of 200 a statement: its events and `calendar_events`, its contacts and `contact_sources`, their Activity entries
(`audit_events`), and the `calendars` or `address_books` row. An organisation its contacts named stays (a deal or
another contact may name it). A calendar a person unlinked before ("This app", kept as the home's own) stays, as does
everything linked through another account. An app with no calendars or books (Gmail, Drive) reads nothing. The calendar or book row goes first, and
a sync of it already under way (its lease isn't waited for) writes a page only while that row is still there and linked
to the account (`whileLinked`, read under its row lock in the page's transaction, so the row's deletion waits for
the page and then finds what it wrote), so it brings nothing back.

**Copies reached only on their own machine** (`APP_PUBLIC_URL` on localhost or 127.0.0.1,
such as Preview or a home server; never a staging or production server started without `APP_PUBLIC_URL`, which is
reached from elsewhere though its links fall back to localhost, `oauth.js` `isLocal`, D-97 amended 2026-12-23):
- `GET …/plugins` says `pasteSignIn: true`.
- An account that needs signing in shows a box for the address the sign-in tab ended on.
- `POST …/connections/finish` (`{ address }`) finishes it, only for that address and for a sign-in of an account the
  person may change. Any other copy refuses it after checking the address, 409 `integrations_sign_in_paste_unavailable`
  (D-97, amended 2026-12-11): its sign-ins finish only in the browser they started in.

**Files in the home's Google Drive or OneDrive accounts**:
- `list_drive_files` shows the newest five (more only when the person names a number).
- `create_drive_document` makes a Google Doc from simple HTML, or for OneDrive a Word file made with the word app (a hidden draft in the chat's files, removed once it's read, so no copy stays there; a step the word app refuses is answered in its words and nothing is uploaded), at the top level, with no approval card.
- `bin_drive_file` moves a file to the bin (restorable for 30 days), never a permanent delete. Google Drive is signed in with full Drive access (D-42); a drive connected before that can only change files Mercbot made until it's signed in again.
- The rest of each drive (search, folders, details and sharing, reading, downloading and exporting, making, changing, moving, copying, sharing, Google's comments) is in `driveTools.js` (see `genesis/program/bots/bot-tools.md`).
- Files shown or made appear as a `drive_files` card: logo, name as a link, kind, date.
- A reply that talks about Drive files without any drive tool running is sent back once, its note naming every drive tool (the same kind of check as the calendar's).

**Tools**:
- A plugin's `actions` list names the bot tools that work with it. A grouped tool's actions are listed one by one as `tool.action` (D-42), so Gmail shows 24 rows, Google Drive 19 and GitHub 52.
- A connected app's page shows "N of N enabled". It opens to a switch per action (`PUT …/plugins/:pluginId/actions/:actionId {enabled}`, stored in `plugin_actions_off` per home, app and action; the home's owners and admins change them, since they hold
for everyone's bots in every chat: 403 otherwise).
- An action switched off is refused when a bot calls it (403, "The <action> action of <app> is switched off for this
  home in Connect accounts, so it wasn't run. An owner or admin of the home can switch it on there.").
- `integrations.toolSwitches(options)` gives each reply the apps to skip per tool, the tools to drop when every connected app has them off, and the switched-off actions in words. The bot is told not to do those on the app's website either.

**Account states:**
- `sign_in_state` is `started` when a sign-in begins and `failed` when it's cancelled or refused; it's cleared on success.
- `signed_out_at` says since when the account has needed signing in (again): a trigger on `plugin_accounts`
  (`plugin_accounts_signed_out`, migration `20270214120000_plugin_accounts_signed_out_at.cjs`) stamps it whenever the
  status changes, so every sign-out counts whichever code wrote it, and a sign-out written again keeps the first time;
  it's null while the account is connected. Nothing writes it (D-317).
- `only_connector_writes` (boolean, not null, false by default; migration
  `20270217120000_plugin_accounts_only_connector_writes.cjs`): whether only the person who added the account (its
  `user_id`) sends or changes things through it (D-319). Every read of an account carries it as `onlyConnectorWrites`
  (`accounts.js` `toRecord`), so the accounts the bots are given (`integrations.reachableAccounts`) have it.
- Lines show Connected, Needs more access, or Needs sign-in with Sign in again, Sign in, Reconnect or Try again.
- Each app's tile is its own logo on its brand colour (D-33), else a generic icon for its kind of app; a maker's own
  icon sits on a white tile with a thin border (D-34, `MercbotPluginLogo.vue`).
- The installed overview shows each app's worst state as words (Connected, Needs sign-in, or No account yet), its parts
  (its accounts and skills counted, "2 accounts, 1 skill", else the app's description), and six apps before "Show all N apps"; a row opens the app, and starts no sign-in.
- Private skills follow it, with "Open a skill to change its name, description or instructions." once there is one. Skills
  (the shell's, `openSkills`) opens the modal on this page (`startPage: "manage"`) scrolled to them.
- Opened again, the modal reads the list while it shows the one it had, so it's usable at once (`load`). What changed
  meanwhile is newer than that read and stays when it lands: the apps an answer gave (Request's, Connect's, a
  sign-in's, a switch's), and the private skills once one is saved or deleted (`tests/e2e/connector.spec.ts`).

**Sign-in pages** (`signInPage.js`, D-110): a title and a sentence, then one main button and a small **Back to
Mercbot** (the way back of a same-tab sign-in, else `/`).
- Connected: "Connected to <provider>", **Close**. In its own window it tells the shell's tabs and closes itself once
  one answers; in Mercbot's own tab it goes straight back.
- Not connected: "Couldn't connect" and why, **Try again** (the sign-in's start, from session storage; else Close).
- A work account whose organisation must approve first gets a copyable approval link for IT: Microsoft admin consent, or Google's admin console with the client ID.
- **Close** calls `window.close()`; a window the browser keeps (one a page didn't open) shows "You can close this tab
  now." 300 ms later instead. Only a path on this site is followed. The script is served at
  `/api/connections/sign-in-page.js`, for a Content Security Policy without inline scripts.
- `/account/connect` says "Getting the sign-in ready…" (under "Signing in") while it reads the apps, never a blank page.
- `/account/connect` for an app this copy doesn't connect (a Try again kept from before it was removed) says so ("That
  app isn't one this copy of Mercbot connects. Close this and choose it again in Connect accounts."), never a blank page.
- `/account/connect` without a `home` (a sign-in link cut short) asks nothing of the server and says "This sign-in
  link isn't complete. Close this and start again from Connect accounts.", never the server's own words.
- `/account/connect`'s problem page has Close: it closes the sign-in's window, or, in a tab the sign-in took (a
  phone), replaces the page with where the sign-in began (`takeWayBack`), through the router.

**Naming accounts:**
- When a tool spans several apps (calendar: Google and Outlook), accounts are listed as "App: label · address", in the apps' order, Google first.
- The bot can name an account by its app ("the Google one"), with or without the address.
- To the person, a bot names accounts in words, by whose each is and its app ("your Google calendar, which the home
  shares", "Ana's Outlook calendar", "the home's Gmail Sam connected"), never by address: an address only when the
  person asks for it, or the shortest part that tells two otherwise alike apart (`botAgent.js`, `connectedApps.js`
  `NAME_ACCOUNTS` in the several-account answers). Addresses stay in the state note and tool results for the tools'
  `account` field. The person's own account is still the home's (D-111): calling it theirs, the bot says the home shares it.
- "My calendar" picks the person's own address, and the first app's account when one address is in two apps. With no
  calendar account connected, or when the person names the Calendar app, it is the home's Calendar app: the bot adds the event to
  its events table (`data_create`), and offers to connect Google Calendar or Outlook only when asked for one by name. When
  the only calendar account is someone else's, the choices the bot offers include the home's Calendar app.
- Calendars set to UTC use and name the person's own zone.

**Apps that host their own connection point** (D-34, the general connector: the app's sign-in and actions in
`connector.js`, its accounts' keys in `connectorAccounts.js`):
- A plugin's `mcp` block names its address (`url`), the action whose answer's first email labels the
  account (`whoami`), the actions that tell other people (`sends`, simulated in a test copy, D-69), and
  optionally `scopes` and `env` (the copy's own registered app, `<ENV>_CLIENT_ID`/`_SECRET`, for an app without
  self-registration, used only at the catalogue's own address: an app each person reaches at their own `mcp.address`
  never gets it, as its sign-in server would get the secret; `connector.js` `register`, D-265 amended 2026-12-23). Its `skill.md` (after `---`) is the app's `guide` for bots.
- The first sign-in finds everything from the app (MCP authorization): an unsigned call answers 401
  naming its description (RFC 9728), which must describe that very address and names its sign-in server
  (RFC 8414, path insertion and OpenID fallbacks); a server without PKCE (S256) is refused, and so is any
  description, sign-in server or endpoint not on https when the app's own address is (a description's
  redirect is followed only to such an address, and an MCP call follows none). Every request to the app and
  its sign-in server (discovery, registration, code exchange, renewal, withdrawal, MCP calls, each redirect)
  goes through `publicFetch`, which connects only to public addresses (`@local/account/public-address`):
  one written as a private address (10.0.0.1, [::1], 169.254.169.254) or a name leading to one is refused,
  in discovery as `integrations_connector_discovery_failed` naming it. Mercbot then
  registers itself there as a public client (RFC 7591) and keeps it, sealed, in `connector_apps` (one row
  per app, read by every server on each use, D-15). A copy whose return address changed, or an app whose connection
  point in its `plugin.json` changed, is found and registered again; a sign-in refused with
  `invalid_client` drops the row so the next registers again. Scopes in `mcp.scopes` (Calendly's) win
  over what the app's description lists.
- Every copy signs in directly (never through the hub), with PKCE and the app's address as `resource`
  (RFC 8707) on the consent screen, the code exchange and every renewal; the same callback, sign-in pages
  and account rows as Google's. Right after a sign-in the app's actions are listed and stored in
  `connector_apps.tools`, which is what **Tools** shows (`{ id, name, reads }`); none until someone connects.
- **An app that signs in with a key** (D-288, `mcpKeyCredentials.js`): `mcp` plus `credentials: { kind: "mcp-key" }`,
  one secret field. The pasted key (a "Bearer " prefix taken off, one with spaces refused, 400
  `integrations_key_invalid`) is tried with the app before it's kept (refused: 400 `integrations_key_refused`), sealed,
  never renewed, sent only to the app's connection point; its actions go in a `connector_apps` row naming no
  registration. The app turning it down later signs the account out (409 `integrations_connector_signed_out`); removing
  it withdraws nothing at the app. With `"actAs": "email"` the app's keys follow docs/mcp-keys.md (D-290, JSKIT's MCP
  endpoint): the form's "Whose key" (`keyKind`, a field with `choices`; a choice marked `managers` is offered only to
  the home's owners and admins) says whether it's the person's own user key or the home's super key. A user key names
  nobody; the home's key names, in `Act-As-User`, the person whose turn it is by their sign-in address, read on the
  server on every call. Before it's kept the key is tried naming the person adding it, then naming nobody, and refused
  unless it's the kind it was added as (400 `integrations_key_not_yours`, `integrations_key_person_unmatched`,
  `integrations_key_acts_for_anyone`, `integrations_key_acts_as_maker`); only owners and admins add or replace the
  home's key (403 `integrations_home_key_forbidden`). The kind is sealed with the key (`{ key, keyKind }`) and read
  out as `keyKind` on `reachableAccounts` and Connect accounts' account lines. CompAS (`plugins/compas`) is the first:
  reached at the workspace MCP address each person gives in full
  (`https://<host>/api/w/<workspace>/mcp`); a bare host is explained, never guessed at (docs/mcp-keys.md).
- **A person's own app** (`"personal": true`, D-288, D-290): its own accounts act as the person who added them, so bots
  use one only on that person's turns: a call for anyone else is refused before anything is sent (403
  `integrations_key_not_theirs`). A person's own key wins; a person without one uses the home's key, if there is one,
  acting as them; else they're told to connect their own. The app having no user for them answers the home's key 403:
  409 `integrations_key_person_unmatched`, telling them to connect their own, and the home's key stays connected. Only
  the person who added an account enters its own key (403 `integrations_personal_account_forbidden`), though the home's
  owners and admins may remove it, and its line says "Only you, and your bots, use … : it acts as you."; the home's
  key's line says "Everyone in …, and their bots, use the home's key: it acts as each person, by their sign-in address,
  unless they add their own key."
- `integrations.connectors`: `apps()` (the catalogue's `mcp` entries), `actions(accountId, options)` (the
  app's MCP tools for that account, kept 10 minutes per server, less the switched-off ones, named in `off`)
  and `use(accountId, name, input, options)` (`{ text, isError }`; 403 `integrations_connector_action_off`
  for a switched-off one). Each is one short Streamable HTTP conversation (initialize, then the request,
  JSON or server-sent events, then the session is ended).
- Keys: a key about to run out is renewed first, a key the app refuses (401/403) is renewed once and tried
  again; a renewal refused (`invalid_grant`, or none possible) signs the account out (Needs auth, label kept)
  with 409 `integrations_connector_signed_out`. A renewal holds the account's row lock
  (`accounts.withLockedAccount`): of two servers renewing at once, the second takes the first's new key, as
  Notion and Todoist take each refresh key once (D-15). Removing an account withdraws the sign-in at the app too, where
  it offers revocation.
- Connect accounts' **Tools** read the stored actions in one statement however many registrations there are
  (`connectorAppsRepository.js` `storedRegistrations(connectorApps, { plainKeys, homeKeys })`: every other app's one
  registration, found by its key (`plainKeys`, the catalogue's apps reached at one address), and for an address app the
  first that listed its actions among the registrations at the addresses of the home's own accounts, none for a home with
  none, so another home's registration never decides a home's actions or which an owner may switch off; `connector.js`
  `storedTools`, `integrationsService.js` `connectorActionLists`, D-265 amended 2026-12-06).

**Apps at each person's own address, and their event streams** (D-265; Vibe64, `plugins/vibe64/plugin.json`):
- An app whose `mcp.address` names one has no connection point in the catalogue: the Add account step asks for it and
  the account keeps it (`plugin_accounts.address`), https with the app's path added when none was given and no name,
  password, query or fragment (`connector.js` `connectionPoint`). Each address is its own sign-in server, its
  registration kept in `connector_apps` under `<app>@<hash of the address>` (`registrationKey`); a registration at an
  address no account in any home uses any more is forgotten as its last account goes (`accounts.whenRemoved`,
  `connector.forgetUnused`: the bin, removal from the home and departures alike). However many accounts a removal takes,
  it asks once which of their addresses any account of those apps in any home is still at (`accounts.addressesInUse`,
  `ACCOUNT_FILTERS.addressIn`, reading the accounts at those addresses alone through the partial index
  `ix_plugin_accounts_address`, migration `20270110140000`) and deletes the rest's registrations in one statement
  (`CONNECTOR_APP_FILTERS.pluginIds`). An address written with its last slash or without (`…/mcp`, `…/mcp/`) is one
  workspace with one registration, so removing an account at one spelling never forgets the registration another
  home's account at the other still uses.
- Links, never values (`"elicitation": "url"`): a link the app asks to show during an action is posted in the chat with
  an **Open Vibe64** button only when it is on the app's own address (`shownLink`); an app marked `"secrets":
  "own-pages"` is never sent an input named as a secret, at any depth (walked with its own list, no recursion or depth
  cap; 400 `integrations_connector_secret_input`). One action shows at most 3 of the app's links: the rest are declined
  unshown and the action's wait isn't started again.
- Bounds on an app at an address a person gives (D-265, amended 2026-12-06; `connector.js`): an answer read whole
  (descriptions, registration, the sign-in's token answer, an action's result) past 8 MB is refused, 502
  `integrations_connector_too_big` ("Vibe64 sent more than 8 MB in one answer."); a held stream that sends more than 60
  messages in a minute is ended, 502 `integrations_connector_flooding` ("Vibe64 sent more than 60 messages in a minute, so
  Mercbot stopped listening to it for now."), the 61st reaching no one, and is opened again after its pause.
- Watches (`connectorWatches.js`, `connector_watches`): a bot's watch, unwatch and list never reach the app directly;
  Mercbot keeps each watch, at most 30 an account, counted and added under the account's row lock (409
  `integrations_watches_full`), and only for a turn that may use the account's key: on another person's own key
  watching, ending and listing are refused first, 403 `integrations_key_not_theirs` (`connectorAccounts.js` `mayUse`,
  D-290 amended 2026-12-23), and tells the servers ("connector-watches" notices). A watch the app couldn't be asked
  for on the way (a 502, a timeout, a busy answer, a refused key) stays kept and is asked for again at the next change
  or reopened stream; only the app's own refusal, or the app ending it, removes it, and the person is told why.
- Held streams (`connectorStreams.js`): one web server holds each connected account's stream, claimed with SKIP LOCKED
  under a 90-second lease on the database's clock (`plugin_accounts.stream_holder`, `stream_until`), renewed every 20
  seconds, every lease a server holds in one statement (`accounts.renewStreams`, answering the ids it still holds; a
  stream whose lease another took stops); every server sweeps for free streams every 30 seconds; a stream that ends opens again after 5 s, 30 s, 2 and
  5 minutes; a stopping server hands its streams over (D-19). A stream message past 8 MB fails
  (`integrations_connector_too_big`) instead of being held whole. Each event goes to the person who connected the
  account, through the bots' `appEvents.js` (`genesis/program/bots/bot-tools.md`).

**Request pace** (D-96, `appRequests.js`): every request to a connected account's app goes through the account's own
`fetch`, which integrations makes: `connections.accessToken` answers it beside the key (`fetch`), and the bots' keys,
the general connector's actions and listings, a credentials kind's reads and the home's Drive storage use it.
- Each plugin that reaches a service declares the service's published limit, `limits: { requests, seconds, source,
  says }` in plugin.json (one a second when none is declared). An account's `pace` (`plugin_accounts.pace`, null for
  every account that never chose one, which is Normal, `DEFAULT_PACE`) takes a share of it: Gentle a tenth, Normal four
  tenths, Fast nine tenths; half that share may go at once and the rest is spread evenly over the limit's window (a turn
  every `seconds / (share / 2)`, rounded up to a whole millisecond, as the turn is kept).
- One request carrying several of the app's calls (Gmail's batch, Graph's `$batch`) takes one turn per call it carries:
  the account's `fetch` takes `init.turns` (a whole number, 1 unless given, never sent to the app) and moves the next
  turn on by that many, since the service counts each call (`fetchFor`).
- An account's next turn is `plugin_account_turns.next_at`, one row per account, taken under the row's lock
  (`lockOrCreate`), so every server's requests share it (D-15); a request then waits its turn. One more than 20 s off is
  refused with `AppBusyError` (503 `integrations_app_busy`, `{ app, seconds, why }`; the wait is said in seconds below
  two minutes, whole minutes below two hours, then hours, each rounded up). Its `why` is whose wait it is: `busy` while
  the app's own hold-off is in force (`held_until`, below), "Sedna is busy: try again in 24 seconds. Nothing was done.";
  else `pace`, the account's own Request pace, never said as the app being busy: "Keeping to your Request pace for
  Sedna: next request in 24 seconds. Nothing was done." A tool gives the bot that (`busyAnswer`), and for the pace that
  the app refused nothing and that whoever may change the account can choose a faster pace in Connect accounts.
- A busy answer (429 or 529; 503 with Retry-After; 403 with Retry-After, or with no requests left until the window's
  reset; Google's 403 rate-limit reasons) moves the account's next turn past the wait it names (5 s when it names none,
  an hour at most), and `plugin_account_turns.held_until` to the end of that wait. A wait of 10 s or less is waited out
  once, in turn; a longer one, or a second busy answer, is `AppBusyError`. A 503 to a change is answered to its caller
  and never sent again.
- Each wait is told before it to whoever the work in progress listens (`@local/account/app-waits`, `appWaiting(app,
  why, ms)`: `busy` for a wait inside the app's hold-off, this request's busy answer or another's, `pace` for any other
  turn still to come), which a bot's step does, so its status line names the app holding it up (turns.md).
- A request ends with its signal, as fetch's own does: the one it gives (`init.signal`), and the end of the work sending
  it (`endingAppRequests(signal, work)`, `appRequestsEnd()` in `@local/account/app-waits`), which each bot's tool call
  carries, its AI SDK `abortSignal`, so its turn's Stop (D-172) reaches every app's request without a tool passing it.
  One whose signal has aborted takes no turn and sends nothing; one waiting its turn stops waiting at once, rejecting
  with the signal's reason, and isn't sent; the app's fetch gets the signal, so one under way ends too. A turn taken and
  then not used stays taken. The work's end ends only what it sends while it runs: a context the work leaves behind (a
  timer or an emitter made in it) keeps the store, and a request sent from there later isn't the work's. An app's
  script the work runs is the work's: the script pool answers each run's host calls in the run's own context.
- `PUT …/plugin-accounts/:accountId/pace` (`integrations.choosePace`) changes it: the person who added the account and
  the home's owners and admins (403 for anyone else, 404 for an account of another home). The app's page shows **Request pace** with
  a choice per connected account (`MercbotRequestPace.vue`); the list's accounts carry `pace` (`normal` when unset).
- A general connector's session handshake (initialize, initialized, ending the session) is the protocol's own and goes
  unpaced; making a key (sign-in, renewal, a credentials kind's `mint`) is too.

**Connect card:** an app Mercbot can't connect to yet still gets its card, with an "Ask for it" button that opens the app's page.

**Bots.** Bot tools reach the home's accounts through `integrations.reachableAccounts(options, filters)`
(only the connected accounts of the tool's apps) and `connections.accessToken(id, options)`, and
name and draw apps from the catalogue (`integrations.app`, `appName`, `appNamed`, which finds no app for a blank
name) without reading any table; `reachableAccount` reads the one account a call names (an app's email, its mailbox). The bot's current state names who connected each account ("connected by them", or "the home's, connected by <name>",
`integrations.namesOf`); a mailbox someone else connected shows its bot no sign-in codes or links (D-111,
`genesis/program/bots/bot-tools.md`). An account someone else connected is used as freely as one's own (D-111; the
owner, 21 Dec 2026, amending D-311): sending, forwarding and calendar changes there go by the usual rules of the person
acting, a bot's card in the chat or an app's pressed button's confirm for the person who pressed
(`genesis/program/apps/connected.md`); `user_id`, who added the account, only names it on a calendar's card and in the
bot's words. The bots hear of
each account that turns connected through `connections.whenConnected(listener)`: a sign-in's callback
(`finishSignIn`) and a hub's sign-in found by `syncPending` save the account and tell each listener
`{ pluginId, userId, homeId }` inside one transaction
(`accounts.savedConnected`), so a listener that fails rolls the sign-in back with it, and each listener's answer
runs once that has committed (the bots' connect follow-ups, D-77). Each person's place in an app's events feed (D-225,
Sedna's recent mail) is `connections.feedPosition(accountId, options)` and `keepFeedPosition(accountId, position,
options, { after })` (`feedPositions.js`, `plugin_account_feeds`, one row a person and account in the home): with
`after`, the place read from, it's kept only while the place is still that one, and still the call's own person's on
that account (`onlyIf` holds the account and the person, D-225 amended 2026-12-23), so of two readers on two servers one
keeps it and the other is told it lost (`false`), and an `after` naming someone else's place keeps nothing.

Connected accounts and the bridge (D-31): a plugin's `oauth` block names its
provider (`google`, `microsoft`, `github` in `oauth.js`) and scopes. With the
copy's own registered app in Env (`<PROVIDER>_CLIENT_ID`/`_SECRET`, or `_TEST_`
ones while `APP_PUBLIC_URL` is local), a copy signs people in directly; every
provider returns to the public `GET /api/connections/callback`, which answers with a
small page (its approval page's Copy button is `GET /api/connections/sign-in-page.js`, so the page has no inline
script). A sign-in belongs to the browser that started it (D-97, `signInBinding.js`): `POST
…/plugin-accounts/:accountId/connect` gives that browser a cookie of its own, `mercbot_sign_in_<first 16 characters of
the state>`, HttpOnly, SameSite=Lax, path the callback's, Secure at an https address, 15 minutes, and
`oauth_states.binding` keeps only its sha256. The callback finishes a sign-in only when its request brings that cookie
back, and clears it; from any other browser it answers 400 `integrations_sign_in_other_browser` before anything is
taken or saved, so the sign-in stays for its own browser. A pasted address (`connections/finish`, on a copy reached only on its own machine) is tied to the
signed-in person who may change the account instead. Without one, a copy linked to a hub (`MERCBOT_HUB_URL`, another Mercbot that connects accounts for it;
no default, and without it Settings says none is set up and linking refuses) borrows the hub's app: the hub keeps the
long-lived permission and the copy fetches hourly keys, calling the provider itself. Linking is Settings → Mercbot
account (`POST /api/bridge/link`, `POST /api/bridge/link/check`; its status and unlinking are asked from the current
home, `GET/DELETE /api/w/:workspaceSlug/bridge/link`). The link is every home's, so only whoever runs this copy
(`mercbot.copy-runners`, D-84) starts or claims it (403 `integrations_link_forbidden` otherwise; the status's `canLink` says whether Settings offers Link), and each of the
two routes takes ten requests a minute from one address, as the routes that start a sign-in (`.../connect`), check API
credentials (`.../credentials`) and search an app's users (`.../app-users`) do. The copy asks the hub for a link request
(`POST /api/bridge/link-requests`), the person approves its code at the hub's approval address (the page checks every
7 seconds, 8 a minute under the check route's ten, and a check refused for its pace (429) waits for the next one; after
15 minutes it says "The link wasn't approved in time. Start again."; a Link answered after the person left the section
starts no checks; `MercbotSettingsLink.vue`), and the copy claims its
install token once (`POST /api/bridge/link-requests/:id/claim`). It then calls the hub's
`POST /api/bridge/connections`, `GET /api/bridge/connections/:ref`, `POST /api/bridge/connections/:ref/token`,
`DELETE /api/bridge/connections/:ref` and `DELETE /api/bridge/install` with `Authorization: Bearer <install token>`
(`createHttpHub` in `hubLink.js`, which keeps the link too). Mercbot itself is no hub: it keeps no linked copies. A
feature that is one lends this copy's registered apps through the optional capability
`mercbot.integrations.bridged-sign-ins` (`BridgedSignIns` in `types.js`):
`connections.startBridgedSignIn(pluginId, { connectionFor, lentTo })` refuses an app this copy has no registered
app for (409 `integrations_hub_sign_in_unset`) or that hosts its own connection point, asks the feature for its bridge
connection and starts the sign-in for it (`oauth_states.bridge_connection_id`), for `lentTo`, the account the linked
copy is linked to (`oauth_states.lent_to`, D-97). It answers this server's page `/account/connect?lent=<state>`, not
the consent screen: that person begins it there signed in, on its Continue (the page says a copy of Mercbot linked to
their account asks to sign them in to an app, D-97 amended 2026-12-23; `POST /api/connections/lent/begin {state}`,
`beginLentSignIn`), which gives their browser the sign-in's cookie and answers the consent screen and the app's name;
anyone else gets 403 `integrations_sign_in_other_account`, an unknown or old state 400
`integrations_sign_in_link_expired`, and beginning again moves the sign-in to the browser that did. The copy's own
browser keeps nothing: `connect` answers only the hub's `url`. The callback asks the feature which
app that connection is for (`pluginOf`, none once it's gone or when no feature keeps them, which refuses the sign-in)
and hands it the label and the tokens sealed for that connection (`signedIn`, "bridged_sign_ins:tokens");
`connections.bridgedToken(connectionId, pluginId, sealedTokens, save)` answers an hourly key, renewing it, and handing
the renewed tokens sealed to `save`, when it ran out; `withdrawAll` opens a lent sign-in's tokens for the connection its
`bridgeConnectionId` names. Every secret here is sealed for its row by the account's sealed values (`sealedAt.js`, the
account's Program page): an account's keys and API credentials by its id, a sign-in's verifier by its state, a kept
withdrawal by its id, a registration by its key, this copy's link to a hub by its id; each column but the verifier's
(15 minutes) is added to the account's re-seal upkeep, which keeps them sealed as the key keeper in use seals now.
Without the account's sealed values or a key keeper, nothing is sealed, so no app can be connected (503
`integrations_vault_key_missing`). Bot tools get a key with
`connections.accessToken(accountId, options)` from the `mercbot.integrations` output.
Its `acrossHomes` is for whoever runs the copy and reads in the feature's own system context, which reaches every home:
`accountsOf(userId, options)` lists every account a person added, in every home, in the order they were
added, each with its app, name, label, status, `workspaceId` and `connectedAt`, never
its keys; `disconnect(accountId, options)` disconnects any account by its id, the safety action people themselves no
longer have (D-110): the app's sign-in withdrawn as a removal's is, at the hub too when it borrowed the hub's, then its
keys, label and status cleared, so its line shows Sign in and its bin; it answers what it disconnected, and refuses an
id no account has with 404 `integrations_account_not_found`.
`accountsThere(accountIds)` answers which of these accounts are still there, in any home, each with its `signedOutAt`
(`accounts.stillThere`, a map by id, one read whatever their number, in the feature's own system context): the files
feature's servers ask it for the Google Drive accounts homes keep their files in, and remove their working copies of a
home whose account went or has needed signing in again for 24 hours (D-317).
A key from a direct sign-in that is about to run out (less than a minute left) is renewed
holding the account's row lock (`tokenRenewal.js`, `accounts.withLockedAccount`, D-15): of two servers renewing at
once, the second takes the first's new key, so the provider is asked once. A renewal the
provider refuses (`invalid_grant`: access withdrawn, or a testing app's week ran out) signs the
account out (Needs auth) with 409 `integrations_sign_in_ran_out`; any other failure is 502
`integrations_renewal_failed` and leaves it signed in. `connections.accessToken(id, options, {refused})`
also renews a key the provider turned down before it ran out (`refused`, D-80), under the same lock and only while
it's still the saved key, so of several servers that saw it turned down one asks the provider; it answers `renewed`
when this call asked. A home's files kept in Google Drive get their keys this way (D-80). Outside staging and production only (`APP_ENV`, D-87), `MERCBOT_TEST_GOOGLE_DRIVE_URL` makes the
stand-in Drive (`tests/support/fakeDrive.mjs`) Google's sign-in for connected accounts too
(`standInGoogle` in `IntegrationsFeature.js`), for the Test Preview. It is signed in to with the copy's own Google app
(`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, as `credentials` picks them), and takes only the client it knows
(`STAND_IN_GOOGLE_CLIENT` unless started with another), as Google does: without the app nothing is renewed, and one it
doesn't know is refused `invalid_client`, each 502 `integrations_renewal_failed` with the account left signed in. A
computers server renews a Drive home's key the same way (D-131, `tests/server/serverRoles.integration.test.js`).

**GitHub through the copy's GitHub App** (D-128, `githubApp.js`, `githubAccess.js`): with `GITHUB_APP_ID`,
`GITHUB_APP_SLUG` and `GITHUB_APP_PRIVATE_KEY` (PEM, or with `\n` for line breaks; the `GITHUB_TEST_APP_` ones on a
local copy when set, `githubAppSettings`), `GITHUB_CLIENT_ID`/`_SECRET` are the App's client and signing in to GitHub
is the App's user-to-server sign-in: a `ghu_` key for 8 hours, renewed with its `ghr_` key like any other
(`tokenRenewal.js`), seeing only what both the person and the App reach. `finishSignIn` reads the App's
installations the person reaches (`GET /user/installations`) and keeps them in the account's sealed tokens
(`installations: [{ id, account, accountType, all }]`, kept across renewals by `oauth.js` `stored`). When there are
none, the callback's page says "Next, install Mercbot's GitHub App on GitHub and choose the repositories your bots may work on.
Each bot still asks you before it uses one." with **Install on GitHub** (`signInPage`'s `next`, which keeps the page
open). The App's Setup URL, public `GET /api/connections/github/installed`, answers a static page ("Mercbot's GitHub App is
installed on GitHub", or "The repositories Mercbot's GitHub App reaches are changed" for `setup_action=update`). It never uses its
`installation_id`, which anyone could send. A single-user copy lets it through without the key's cookie, which
SameSite=Strict keeps from a redirect off github.com (`gate.js`). Connect accounts shows an App-signed account's
`github: { reaches: [{ account, all }], chooseUrl }` ("Mercbot's GitHub App is on …" with **Choose repositories**, or "isn't
installed on GitHub yet" with **Install on GitHub**). An account signed in before the App (a `gho_` key) reads as
before: `lacksAccess` is true for it, so it shows **Sign in again**, and signing in again goes through the App.
- `connections.github` (`createGithubAccess`) is a person's own GitHub for bots' commands: only the call's person's
  own connected GitHub accounts in the call's home that were signed in through the App (`ownAccounts`; every home
  account is everyone's for reading, D-111, but a key that pushes acts as its person). Refusals: 409
  `integrations_github_app_unset` (no App), `integrations_github_sign_in_again` (only accounts from before the App, or
  GitHub turned the key down) and `integrations_github_not_connected`, each said to the person themselves ("Your own
  GitHub isn't connected in this home: connect it in Connect accounts, then try again."). `repository(options, owner/name)` answers `{
  repository: { id, fullName, private, write, defaultBranch }, accountId }` as their own key sees it (`write` from
  their push, maintain or admin), or null. `repositories(options, { words, after })`, behind `GET
  /api/w/:workspaceSlug/github/repositories?q=&after=`, answers a page of 20 of their repositories in the App's
  installations whose owner/name holds the words, `next` (an opaque place: account, installation, page and entry)
  and `installUrl`. Each request reads at most 5 of GitHub's pages of 100, so a person with thousands of
  repositories gets an answer at once, and it keeps the installations it read with the account's tokens.
  `commandKey(repository)` makes the App's installation key for that repository alone: the App's JWT (RS256, issued a
  minute early, 9 minutes), `GET /repos/{owner}/{name}/installation` (409 `integrations_github_not_installed`), then
  `POST /app/installations/{id}/access_tokens` with `repository_ids: [id]` and `permissions`. Those are Contents,
  Pull requests and Issues write with Actions, Checks, Statuses and Metadata read where the person can push, all read
  otherwise, and never Workflows. GitHub's answer must reach exactly that repository, or the key is withdrawn and 502
  `integrations_github_key_too_wide`. The key lasts at most an hour (GitHub's limit), and `revoke` withdraws it
  (`DELETE /installation/token`). The private key never leaves this module.
- Picking repositories (`MercbotGithubRepoPick.vue`) that finds none says "None of yours matches “<words>”.", or with
  no words "Mercbot's GitHub App reaches none of your repositories yet."
- A copy linked to a hub has no App key, so its bots' commands can't push (not built).

Unlinking (D-31) signs out every account that borrowed the hub's sign-in, in every home. The person who
linked the copy may unlink it; so may the owners and admins (`workspace.settings.update`) of a home that
person is an active member of (`workspaces.memberships`), asking from that home; once the linker's account is gone
(`linked_by` null), whoever runs this copy (`mercbot.copy-runners`, `runsThisCopy`), never the owners and admins of any
home (D-31 amended 2026-12-23). Anyone else gets 403 `integrations_unlink_forbidden` (`unlinking.js`). A link still waiting for
approval is withdrawn only by whoever may start one (`canLink`; 403 `integrations_link_forbidden` otherwise, 2026-12-11);
the status says `canUnlink`, and Settings asks before unlinking. Settings' "This copy of Mercbot" section shows a placeholder while the link is read, and "This copy's link couldn't be read." with Try again if it wasn't. An unlink from a home is recorded in that
home's Activity trail through `mercbot.apps`' `activity.record` (via `settings`, `changes.unlinkedCopy`).

**Apps connected with a home's API credentials** (D-93): a plugin's `credentials` block names its `kind`
(`credentials.js`; Sedna's is `sednaCredentials.js`), the `fields` of its form (`id`, `label`, `secret`, `kind`
(`link`: a visible web-address field), `prefix`, `suffix`, `hint`, `optional`, `maxLength`), `help`, a `page` link (`{tenant}` filled from the typed address) and
`home: true`, which makes its credentials the whole home's. Only owners and admins add such an app (`POST …/plugins/:pluginId/install`
answers a member 403 `integrations_home_app_forbidden`, and makes one home account however many add it, even at the
same moment: the partial unique index `ix_plugin_accounts_home_app_unlabelled` on `(workspace_id, plugin_id)` where
`name` is empty, for these apps only (D-110; other apps' home accounts may all go unlabelled), makes the second add
lose the insert race and find the first, D-94), add its accounts (a second one needs a label, 400
`integrations_account_label_missing`, also when two unlabelled adds come at once: the second finds the first's), enter its credentials (403 `integrations_home_app_forbidden` for anyone else) and
remove it with its bin, which forgets its people matches too; **Change credentials** enters new ones (**Save link** and
**Change link** when every field is a link, as a calendar feed's is).
- `POST …/plugin-accounts/:accountId/credentials {fields…}` checks the values with the app before saving anything:
  each declared field (400 `integrations_credentials_field_missing`, `_long`), the kind's `normalize` (Sedna: the
  tenant one DNS label, 400 `integrations_sedna_tenant_invalid`), a key (`mint`: 400 `integrations_credentials_refused`
  for a wrong ID or secret, 400 `integrations_sedna_tenant_unknown` for no such organisation) and `check` (Sedna:
  `GET /company/me`, whose name labels the account, and the home's first 50 people matched by email address: the
  organisation's users a hundred a request when they fill no more pages than there are people, else one person at a
  time, each in the account's Request pace). It then seals `{ values, access, expiresAt }` in `plugin_accounts.tokens`, marks the account connected
  (`accounts.connectedHere`, which tells `whenConnected` listeners), and answers `{ credentials: { app, label, matched,
  unmatched, more }, plugins, skills }` (`more`: how many people past the first 50 weren't looked up, Sedna's a number,
  every other kind's false), which Connect accounts says once saved: "<App> is connected as <label>. N people found by email
  address.", then how many weren't found and how many more weren't checked yet (`appsCatalogue.js`
  `credentialsSavedWords`, 2026-12-11).
- **Personal credentials kinds** (`home: false`): Email (any provider, `emailCredentials.js`, D-257: address, app
  password, servers filled in for the common providers (`EMAIL_PRESETS`, whose domains the setup guide lists too),
  Microsoft's addresses refused to Outlook, both servers signed in before saving, a server on a private address never
  connected to), CalDAV and CardDAV (`davCredentials.js`: a server's home found and kept with the credentials) and a
  calendar feed (`icsCredentials.js`, D-260: an https or webcal link, read before it's kept, which must be a calendar and
  whose name labels the account; up to 3 redirects followed, each https with no name or password and asked through the
  same public-address fetch, a fourth or any other refused in words). A kind's `check` may answer `values` to keep in
  their place, and `via`, the fetch its app is reached with (public addresses only, answers capped); the label a kind
  finds is cut to the 200 characters an account's label holds. `credentials.setup` in plugin.json gives the form a
  setup guide per provider (`MercbotSetupGuideDialog.vue`), opened on the provider what's typed names (a provider's
  `domains`, or its `paths` on the server), field by field. `credentials.test` gives a Test: `POST
  …/plugin-accounts/:accountId/credentials/test {fields…}` runs the kind's `test` on what is typed, step by step, nothing
  saved, at most 5 an account in 10 minutes for every server alike: each test is a `credential_tests` row, counted
  under the account's row lock, the account's rows older than 10 minutes removed once the next is taken or refused, in
  a statement of its own outside the try's transaction, so two tries at once never deadlock (429
  `integrations_credentials_account_tests_limit`; 409 `integrations_credentials_untestable` for a kind without one, and 403
  `integrations_home_app_forbidden` for a home's own credentials tested by anyone but its owners and admins, before
  anything is counted). A person's tries of a typed password, Tests and saves of the kinds marked `signsIn` (Email,
  CalDAV, CardDAV) together, are at most 10 in 10 minutes across all their accounts and homes (`credentials.js`
  `takeTry`; `credential_tests.user_id` and `what`, "test" or "save"; D-257 amended 2026-12-06): a save takes its try
  after its values are checked and before anything is signed in to, under the account's row lock and a lock on the
  person's tries; past it, 429 `integrations_credentials_tests_limit`, "That's 10 tries of a typed password in 10
  minutes: try again in N minutes." A feed's save (no password) and a home's Sedna credentials are no try. The form drops a Test's answer when what's typed changed while it ran. `credentials.what` words
  the Add step and Availability; fields marked `advanced` (an Email account's name and servers) wait behind More
  options. An app with `servers: "mail"` reaches mail servers, not web requests: it has no Request pace.
- `connections.accessToken` makes a key from the credentials when the saved one is about to run out or was refused,
  under the account's row lock (`tokenRenewal.js`, the kind's `mint` in place of a refresh); until then each use takes
  the saved key with no lock and nothing written, whether the kind says when it runs out in milliseconds (Sedna) or as
  an ISO date (Email, CalDAV, CardDAV, a calendar feed; `oauth.js` `fresh`, 2026-12-11); it answers `api`, the
  address the key is for, built from the credentials alone (Sedna: `https://<tenant>.sednanetwork.com/platform/2019-01-01`;
  an answer of Sedna's redirecting elsewhere is never followed, but is 502 `integrations_sedna_unreachable`,
  `sednaCredentials.js` send, D-93 amended 2026-12-23).
  The app turning the credentials down signs the account out with 409 `integrations_credentials_missing`. A sign-in,
  here or through the hub, is refused with 409 `integrations_credentials_only`; removing the account deletes the credentials.
- Outside staging and production only (`isStagingOrProduction`, D-87), `MERCBOT_TEST_SEDNA_URL` points every tenant at
  the stand-in Sedna (`tests/support/fakeSedna.mjs`, `credentialKinds` in `IntegrationsFeature.js`), for the Test
  Preview.

**Who each person is at such an app** (`appPeople.js`, `plugin_account_people`, kept to the home):
- `GET …/plugin-accounts/:accountId/people/me`: the call's person, `{ app, person, via }` with `person` their app user
  and teams and `via` `email` or `picked`, or `person: null` with `asked` (their pick waiting), `taken` (the user their
  address finds is confirmed for someone else) or `gone` (their confirmed user archived or deleted). A confirmed pick
  comes first, then the one active user with their sign-in address (`homeDirectory` in `IntegrationsFeature.js`).
- `GET …/app-users?q=`: the app's active users whose name or address holds the words (two letters at least), for
  picking oneself.
- `PUT …/people/me {appUserId}`: picks one's own user when one's address finds none (409
  `integrations_app_person_matched` otherwise); 404 `integrations_app_user_unknown` for no such active user, 409
  `integrations_app_user_taken` for one another person of the home has by address or is confirmed as. It waits as
  `asked`, unless the person is an owner or admin, whose pick is `confirmed` at once.
- While who the person is loads, the account shows a line in its shape; a read that failed says why with Try again.
- `GET …/people` (owners and admins, else 403 `integrations_app_people_forbidden`, "Only the home's owners and admins
  can say who its people are at this app."): `{ app, people, more }`, the home's first people the app checks (Sedna's
  first 50, by id) with who each is, then anyone past them who picked (confirmed, or waiting to be), and `more`, how many
  others aren't checked yet, which the page counts ("N more people aren't checked yet: each is found by email address
  when they open this page."); only those people are read, never every member of the home (`homeDirectory`
  `firstPeople`/`peopleAmong`, `homePeopleRepository.js`, 2026-12-11), as saving credentials reads only the first 50
  and the count; `POST …/people/:userId/confirm` confirms a
  waiting pick, checked again (404 `integrations_app_person_not_asked`, "There's nothing to confirm for that person
  any more: their pick was already confirmed or withdrawn."); `DELETE …/people/:userId` forgets a pick, one's
  own (`me`) or, for owners and admins, anyone's. No two people are confirmed as one user of one organisation (a unique
  index), and a pick holds only for the organisation (`org`, Sedna's tenant) it was made in.

## Proved by

- `tests/server/accountDeletionRevokes.test.js`
- `tests/server/revokeRetries.integration.test.js`
- `tests/server/accountRemovalForgetsSync.integration.test.js`
- `tests/server/catalogueTiles.test.js`
- `tests/server/githubApp.test.js`
- `tests/server/integrationsQueryCounts.integration.test.js`
- `tests/server/githubAccess.integration.test.js`
- `tests/server/sednaCredentials.integration.test.js`
- `tests/e2e/sedna.spec.ts`
- `tests/server/connections.integration.test.js`
- `tests/server/signInBinding.test.js`
- `tests/server/connector.integration.test.js`
- `tests/client/appsCatalogue.vitest.js`
- `tests/client/connectPage.vitest.js`
- `tests/server/accountWorkflow.integration.test.js`
- `tests/server/signInReturn.test.js`
- `tests/e2e/accounts.spec.ts`
- `tests/e2e/connector.spec.ts`
- `tests/server/appRequests.test.js`
- `tests/server/requestPace.integration.test.js`
- `tests/server/accountsBelongToHomes.integration.test.js`
- `tests/server/departedAccounts.integration.test.js`
- `tests/server/connectAppsReads.integration.test.js`
- `tests/server/comingSoonList.test.js`
- `tests/client/appsLoading.vitest.js`
- `tests/server/vibe64Links.test.js`
- `tests/server/vibe64Connector.integration.test.js`
- `tests/server/typedCredentials.integration.test.js`
- `tests/server/emailCredentials.test.js`
- `tests/server/davCredentials.test.js`
- `tests/server/icsCredentials.test.js`
- `tests/server/outsideCallLimits.integration.test.js`
- `tests/client/addAccountAddress.vitest.js`
- `tests/client/credentialsTest.vitest.js`
- `tests/server/connectorLimits.test.js`
- `tests/server/accountRefusals.integration.test.js`
- `tests/server/onlyConnectorWrites.integration.test.js`
- `tests/client/appsModalOnlyConnector.vitest.js`
- `tests/client/connectFromCard.vitest.js`
- `tests/client/connectAppsStyles.vitest.js`
- `tests/server/accountConstraints.integration.test.js`
- `tests/server/characterization/pluginsAnswers.integration.test.js`
- `tests/client/settingsLinkPace.vitest.js`
- `tests/client/settingsLinkExpiry.vitest.js`
